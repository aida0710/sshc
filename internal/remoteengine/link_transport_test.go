package remoteengine

import (
	"bytes"
	"context"
	"errors"
	"net"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"sshc/internal/handoff"
	"sshc/internal/testwait"
)

// freezingLink は、途中で黙る SSH の接続を真似る。黙ると、開いてある TCP は何も運ばなくなり、keepalive にも
// 答えない。閉じると、開いてある TCP も切れる。
type freezingLink struct {
	*handoffLink
	mutex sync.Mutex
	// thawed は、黙っていないあいだは閉じている。
	thawed chan struct{}
}

func newFreezingLink(remote *fakeRemoteEngine) *freezingLink {
	link := &freezingLink{
		handoffLink: &handoffLink{fakeLink: newFakeLink(remote.server.URL+"/#x", 0), handoff: remote.handoffDocument("v9")},
		thawed:      make(chan struct{}),
	}
	close(link.thawed)
	return link
}

func (l *freezingLink) freeze() {
	l.mutex.Lock()
	defer l.mutex.Unlock()
	l.thawed = make(chan struct{})
}

func (l *freezingLink) thaw() {
	l.mutex.Lock()
	defer l.mutex.Unlock()
	close(l.thawed)
}

func (l *freezingLink) running() chan struct{} {
	l.mutex.Lock()
	defer l.mutex.Unlock()
	return l.thawed
}

// waitUntilThawed は、黙っているあいだ待つ。接続が閉じられたら、その失敗を返す。
func (l *freezingLink) waitUntilThawed() error {
	select {
	case <-l.running():
		return nil
	case <-l.done:
		return net.ErrClosed
	}
}

func (l *freezingLink) Ping(limit time.Duration) error {
	select {
	case <-l.running():
		return nil
	case <-l.done:
		return net.ErrClosed
	case <-time.After(limit):
		return context.DeadlineExceeded
	}
}

func (l *freezingLink) DialContext(ctx context.Context, network, address string) (net.Conn, error) {
	connection, err := l.handoffLink.DialContext(ctx, network, address)
	if err != nil {
		return nil, err
	}
	carried := &freezingConn{Conn: connection, link: l, written: make(chan []byte, writtenAheadLimit)}
	go carried.deliver()
	go func() { <-l.done; _ = connection.Close() }()
	return carried, nil
}

// writtenAheadLimit は、黙った接続に書いたまま届いていないものを、いくつまで溜めるかである。試験の要求は数個しか
// 書かない。
const writtenAheadLimit = 64

// freezingConn は、本物の TCP と同じく、黙っているあいだに書いたものを受け取り、戻ったら届ける。
type freezingConn struct {
	net.Conn
	link    *freezingLink
	written chan []byte
}

func (c *freezingConn) deliver() {
	for {
		select {
		case content := <-c.written:
			if c.link.waitUntilThawed() != nil {
				return
			}
			_, _ = c.Conn.Write(content)
		case <-c.link.done:
			return
		}
	}
}

func (c *freezingConn) Read(buffer []byte) (int, error) {
	read, err := c.Conn.Read(buffer)
	if frozen := c.link.waitUntilThawed(); frozen != nil {
		return 0, frozen
	}
	return read, err
}

func (c *freezingConn) Write(content []byte) (int, error) {
	select {
	case c.written <- bytes.Clone(content):
		return len(content), nil
	case <-c.link.done:
		return 0, net.ErrClosed
	}
}

// freezingFixture は、SSH の接続を開くたびに freezingLink を渡す Manager である。
type freezingFixture struct {
	manager *Manager
	opened  atomic.Int32
	links   chan *freezingLink
	// refuse が立つと、新しい SSH の接続を開けない（回線そのものが止まった形を真似る）。
	refuse atomic.Bool
	// answerWhileConnecting は、新しい接続を試しているあいだに行う。
	answerWhileConnecting func()
}

func newFreezingFixture(t *testing.T, remote *fakeRemoteEngine) *freezingFixture {
	t.Helper()
	fixture := &freezingFixture{links: make(chan *freezingLink, 8)}
	fixture.manager = NewManager(ManagerOptions{
		Store: newStore(t), LocalVersion: "v9",
		Connect: func(ctx context.Context, _ string) (Link, error) {
			if fixture.opened.Add(1) > 1 && fixture.answerWhileConnecting != nil {
				fixture.answerWhileConnecting()
				<-ctx.Done()
				return nil, ctx.Err()
			}
			if fixture.refuse.Load() {
				return nil, errors.New("no route to host")
			}
			link := newFreezingLink(remote)
			fixture.links <- link
			return link, nil
		},
	})
	t.Cleanup(fixture.manager.Close)
	fixture.manager.linkLimits.lateAnswer = 20 * time.Millisecond
	fixture.manager.linkLimits.response = 50 * time.Millisecond
	return fixture
}

func TestARequestStuckOnASilentSSHConnectionIsAnsweredOverANewOneWithoutWaitingForItsLimit(t *testing.T) {
	remote := newFakeRemoteEngine(t)
	fixture := newFreezingFixture(t, remote)
	if _, err := fixture.manager.AddEngine(context.Background(), "r100"); err != nil {
		t.Fatal(err)
	}
	silent := <-fixture.links
	silent.freeze()

	started := time.Now()
	status, body, _ := forward(t, fixture.manager, http.MethodGet, "")

	if status != http.StatusOK {
		t.Fatalf("a read stuck on a silent connection = %d %s, want its answer over a new one", status, body)
	}
	if waited := time.Since(started); waited > forwardedAnswerLimit/2 {
		t.Fatalf("waited %v, want far less than the answer limit", waited)
	}
	testwait.Until(t, func() bool { return closed(silent.done) })
}

// linkFrozenOnDial は、TCP を開いた直後に黙る SSH の接続である。生きているかの確かめ（Ping）は、黙るまで待ってから
// 始める。確かめは要求1つにつき1回だけなので、遅いマシンで先に済むと、黙ったことに誰も気づかず、要求が待ち続ける。
type linkFrozenOnDial struct {
	*freezingLink
	frozen chan struct{}
}

func (l *linkFrozenOnDial) DialContext(ctx context.Context, network, address string) (net.Conn, error) {
	connection, err := l.freezingLink.DialContext(ctx, network, address)
	l.freeze()
	close(l.frozen)
	return connection, err
}

func (l *linkFrozenOnDial) Ping(limit time.Duration) error {
	<-l.frozen
	return l.freezingLink.Ping(limit)
}

// 開いたばかりの TCP の上で止まった要求は、http.Transport が自分では送り直さない。
func TestAReadStuckOnATCPConnectionJustOpenedIsSentAgainOverTheNewSSHConnection(t *testing.T) {
	remote := newFakeRemoteEngine(t)
	links := make(chan Link, 2)
	links <- &linkFrozenOnDial{freezingLink: newFreezingLink(remote), frozen: make(chan struct{})}
	links <- newFreezingLink(remote)
	link := newHostLink(func(context.Context) (Link, error) {
		return <-links, nil
	}, linkLimits{attempt: time.Minute, lateAnswer: 20 * time.Millisecond, response: 50 * time.Millisecond})
	t.Cleanup(link.close)
	if _, err := link.live(t.Context()); err != nil {
		t.Fatal(err)
	}
	transport := linkTransport{link: link, Transport: &http.Transport{
		DialContext: func(ctx context.Context, network, address string) (net.Conn, error) {
			carrying, err := link.live(ctx)
			if err != nil {
				return nil, err
			}
			return carrying.DialContext(ctx, network, address)
		},
	}}
	t.Cleanup(transport.CloseIdleConnections)

	request, err := http.NewRequestWithContext(t.Context(), http.MethodGet, remote.origin()+handoff.ChallengePath, nil)
	if err != nil {
		t.Fatal(err)
	}
	response, err := transport.RoundTrip(request)

	if err != nil || response.StatusCode != http.StatusNoContent {
		t.Fatalf("a read stuck on a connection just opened = %v, %v", response, err)
	}
	_ = response.Body.Close()
}

func TestAChangeStuckOnASilentSSHConnectionFailsAtOnceAndIsNotSentTwice(t *testing.T) {
	for name, body := range map[string]string{"with a body": `{"kind":"shell"}`, "without a body": ""} {
		t.Run(name, func(t *testing.T) {
			remote := newFakeRemoteEngine(t)
			fixture := newFreezingFixture(t, remote)
			if _, err := fixture.manager.AddEngine(context.Background(), "r100"); err != nil {
				t.Fatal(err)
			}
			(<-fixture.links).freeze()

			status, answer, _ := forward(t, fixture.manager, http.MethodPost, body)

			if status != http.StatusBadGateway || !strings.Contains(answer, "remote_engine_unreachable") {
				t.Fatalf("a change stuck on a silent connection = %d %s, want remote_engine_unreachable", status, answer)
			}
			if status, answer, _ := forward(t, fixture.manager, http.MethodGet, ""); status != http.StatusOK {
				t.Fatalf("the next request = %d %s", status, answer)
			}
		})
	}
}

func TestASilentSSHConnectionIsKeptWhileNoNewOneCanBeOpened(t *testing.T) {
	remote := newFakeRemoteEngine(t)
	fixture := newFreezingFixture(t, remote)
	if _, err := fixture.manager.AddEngine(context.Background(), "r100"); err != nil {
		t.Fatal(err)
	}
	link := <-fixture.links
	fixture.refuse.Store(true)
	link.freeze()
	go func() {
		// 新しい接続を試して断られてから、回線が戻る。
		testwait.Reached(func() bool { return fixture.opened.Load() > 1 })
		link.thaw()
	}()

	status, body, _ := forward(t, fixture.manager, http.MethodPost, `{"kind":"shell"}`)

	if status != http.StatusOK {
		t.Fatalf("a request over a connection that came back = %d %s", status, body)
	}
	if closed(link.done) {
		t.Fatal("the connection that came back was closed")
	}
}

func TestASilentSSHConnectionThatAnswersBeforeTheNewOneOpensIsKept(t *testing.T) {
	remote := newFakeRemoteEngine(t)
	fixture := newFreezingFixture(t, remote)
	if _, err := fixture.manager.AddEngine(context.Background(), "r100"); err != nil {
		t.Fatal(err)
	}
	link := <-fixture.links
	fixture.answerWhileConnecting = link.thaw
	link.freeze()

	status, body, _ := forward(t, fixture.manager, http.MethodPost, `{"kind":"shell"}`)

	if status != http.StatusOK {
		t.Fatalf("a request over a connection that answered late = %d %s", status, body)
	}
	if closed(link.done) {
		t.Fatal("the connection that answered was closed")
	}
}

func closed(done <-chan struct{}) bool {
	select {
	case <-done:
		return true
	default:
		return false
	}
}
