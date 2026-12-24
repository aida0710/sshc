package httpserver

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/labstack/echo/v5"

	"sshc/internal/api"
	"sshc/internal/session"
	"sshc/internal/sshclient"
	"sshc/internal/storage"
	"sshc/internal/terminal"
	"sshc/internal/terminalrestore"
	"sshc/internal/terminalworkspace"
	"sshc/internal/testwait"
)

// scriptedPTY は、テストが押し込んだものを返す PTY である。実プロセスは
// 一つも起きない。
type scriptedPTY struct {
	mutex   sync.Mutex
	pending [][]byte
	written []byte
	ready   chan struct{}
	done    chan struct{}
	info    terminal.ExitInfo
	closed  bool
}

func newScriptedPTY() *scriptedPTY {
	return &scriptedPTY{ready: make(chan struct{}, 1), done: make(chan struct{})}
}

func (p *scriptedPTY) feed(chunk string) {
	p.mutex.Lock()
	p.pending = append(p.pending, []byte(chunk))
	p.mutex.Unlock()
	select {
	case p.ready <- struct{}{}:
	default:
	}
}

func (p *scriptedPTY) exit(info terminal.ExitInfo) {
	p.mutex.Lock()
	if p.closed {
		p.mutex.Unlock()
		return
	}
	p.closed, p.info = true, info
	p.mutex.Unlock()
	close(p.done)
}

func (p *scriptedPTY) Read(b []byte) (int, error) {
	for {
		p.mutex.Lock()
		if len(p.pending) > 0 {
			chunk := p.pending[0]
			p.pending = p.pending[1:]
			p.mutex.Unlock()
			return copy(b, chunk), nil
		}
		p.mutex.Unlock()
		select {
		case <-p.ready:
		case <-p.done:
			return 0, io.EOF
		}
	}
}

func (p *scriptedPTY) Write(b []byte) (int, error) {
	p.mutex.Lock()
	defer p.mutex.Unlock()
	p.written = append(p.written, b...)
	return len(b), nil
}

func (p *scriptedPTY) WriteExact(_ context.Context, b []byte) error {
	_, err := p.Write(b)
	return err
}

func (p *scriptedPTY) keystrokes() string {
	p.mutex.Lock()
	defer p.mutex.Unlock()
	return string(p.written)
}

func (p *scriptedPTY) Resize(terminal.Size) error { return nil }
func (p *scriptedPTY) Hangup() error              { p.exit(terminal.ExitInfo{Signal: "hangup"}); return nil }
func (p *scriptedPTY) Wait() terminal.ExitInfo {
	<-p.done
	p.mutex.Lock()
	defer p.mutex.Unlock()
	return p.info
}
func (p *scriptedPTY) Close() error { return nil }
func (p *scriptedPTY) ForceClose() error {
	p.exit(terminal.ExitInfo{Signal: "killed"})
	return nil
}

type scriptedStarter struct {
	mutex     sync.Mutex
	processes []*scriptedPTY
	commands  []terminal.Command
}

type readinessPTY struct {
	*scriptedPTY
	connected    chan struct{}
	connectedErr error
}

func newReadinessPTY(process *scriptedPTY) *readinessPTY {
	return &readinessPTY{scriptedPTY: process, connected: make(chan struct{})}
}

func (p *readinessPTY) Ready() <-chan struct{} { return p.connected }
func (p *readinessPTY) ReadyErr() error        { return p.connectedErr }

// finishOpen は、非同期の接続が終わったことを知らせる。
func (p *readinessPTY) finishOpen(err error) {
	p.connectedErr = err
	close(p.connected)
}

// askingReadinessPTY is an SSH connection that waits on whether to trust an
// unknown host key, until it is answered.
type askingReadinessPTY struct {
	*readinessPTY
	mutex    sync.Mutex
	question *terminal.HostKeyQuestion
	answers  []bool
}

func (p *askingReadinessPTY) HostKeyQuestion() (terminal.HostKeyQuestion, bool) {
	p.mutex.Lock()
	defer p.mutex.Unlock()
	if p.question == nil {
		return terminal.HostKeyQuestion{}, false
	}
	return *p.question, true
}

// AwaitingPrompt is true as it is for a real connection, whose host key question is a prompt typing can answer.
func (p *askingReadinessPTY) AwaitingPrompt() bool {
	p.mutex.Lock()
	defer p.mutex.Unlock()
	return p.question != nil
}

func (p *askingReadinessPTY) AnswerHostKey(fingerprint string, accept bool) bool {
	p.mutex.Lock()
	defer p.mutex.Unlock()
	if p.question == nil || p.question.Fingerprint != fingerprint {
		return false
	}
	p.answers = append(p.answers, accept)
	p.question = nil
	return true
}

// refusedReadinessPTY は、ホスト鍵が変わったので接続しなかった SSH の接続である。
type refusedReadinessPTY struct {
	*readinessPTY
	change terminal.HostKeyChange
}

func (p *refusedReadinessPTY) HostKeyChange() (terminal.HostKeyChange, bool) { return p.change, true }

type forwardingReadinessPTY struct {
	*readinessPTY
	forwards []terminal.Forward
	next     int
	// bindFailure は、StartForward が待ち受けを開けなかったことにする理由である。
	bindFailure error
	// unreachable は、確かめて開く転送で、転送先へつなげなかったことにする理由の語である。空ならつながる。
	unreachable string
	// checked は、StartForward が転送先を確かめるよう求められたかである。
	checked []bool
}

func (p *forwardingReadinessPTY) Forwards() []terminal.Forward { return p.forwards }
func (p *forwardingReadinessPTY) StartForward(_ context.Context, request terminal.ForwardRequest) (terminal.Forward, error) {
	p.checked = append(p.checked, request.CheckDestination)
	if p.bindFailure != nil {
		return terminal.Forward{Kind: request.Kind, Problem: terminal.ForwardProblemAddressInUse, Temporary: true}, p.bindFailure
	}
	if request.CheckDestination && p.unreachable != "" {
		refusal := errors.New("ssh: rejected: administratively prohibited (open failed)")
		return terminal.Forward{Kind: request.Kind, Problem: p.unreachable, Temporary: true}, fmt.Errorf("%w: %w", terminal.ErrForwardUnreachable, refusal)
	}
	p.next++
	forward := terminal.Forward{
		ID: fmt.Sprintf("pf-%d", p.next), Kind: request.Kind, Listen: "127.0.0.1:" + request.ListenPort,
		To: request.Destination, Temporary: true,
	}
	p.forwards = append(p.forwards, forward)
	return forward, nil
}
func (p *forwardingReadinessPTY) RetryForward(id string) (terminal.Forward, error) {
	for index := range p.forwards {
		if p.forwards[index].ID != id {
			continue
		}
		if p.bindFailure != nil {
			return p.forwards[index], p.bindFailure
		}
		p.forwards[index].Problem = ""
		return p.forwards[index], nil
	}
	return terminal.Forward{}, terminal.ErrForwardNotFound
}
func (p *forwardingReadinessPTY) StopForward(id string) error {
	for index, forward := range p.forwards {
		if forward.ID == id {
			p.forwards = append(p.forwards[:index], p.forwards[index+1:]...)
			return nil
		}
	}
	return terminal.ErrForwardNotFound
}

func (s *scriptedStarter) Start(_ context.Context, command terminal.Command, _ terminal.Size) (terminal.Process, error) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	process := newScriptedPTY()
	s.processes = append(s.processes, process)
	s.commands = append(s.commands, command)
	return process, nil
}

func (s *scriptedStarter) last() *scriptedPTY {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	return s.processes[len(s.processes)-1]
}

func (s *scriptedStarter) opened() []terminal.Command {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	return append([]terminal.Command(nil), s.commands...)
}

// terminalFixture は、ターミナルのルートだけを載せた本物のサーバーである。
//
// Security ミドルウェアはここでは要らない。このスイートが見るのは、その手前を
// 通り抜けたあとにハンドラ自身が何を拒否するかだからだ。トランスポートの規則は
// internal/acceptance が全ルートに対してまとめて表明している。
type terminalFixture struct {
	server   *httptest.Server
	starter  *scriptedStarter
	registry *terminal.Registry
	origin   string
	mutex    sync.Mutex
	// connected は、プロセス内 SSH に渡された alias である。
	connected  []string
	ssh        []*scriptedPTY
	sshReady   []*readinessPTY
	asyncSSH   bool
	forwarding bool
	// askingHostKey makes the next SSH connections wait on a host key question.
	askingHostKey bool
	asking        []*askingReadinessPTY
	// changedHostKey は、次に作る SSH の接続を断る、変わったホスト鍵である。nil なら断らない。
	changedHostKey *terminal.HostKeyChange
	// forwardBindFailure は、次に作る転送できるセッションの StartForward が返す失敗である。
	forwardBindFailure error
	// forwardUnreachable は、次に作る転送できるセッションで、確かめて開く転送の転送先へつなげなかった理由の語である。
	forwardUnreachable string
	// vault は、入出力がロックの状態を読む Vault の役である。
	vault *lockableVault
	// sessions は、サインインのセッションを持つ。signedIn は、この土台の要求を送るブラウザのセッションである。
	sessions   *session.Manager
	signedIn   session.Credentials
	forwarders []*forwardingReadinessPTY
	recorded   []string
	// typedPassword は、次に作るセッションで打ったことにするパスワードである。
	typedPassword  string
	passwordSavers []*passwordSavingReadinessPTY
	typedAnswers   recordedTypedPasswordAnswers
	// restartPrograms は、ターミナルの設定の restartPrograms である。
	restartPrograms atomic.Bool
	// restore は、前のエンジンが残した開き直しの申し出である。
	restore *terminalrestore.Service
}

func (f *terminalFixture) connect(alias string) terminal.Process {
	f.mutex.Lock()
	defer f.mutex.Unlock()
	f.connected = append(f.connected, alias)
	process := newScriptedPTY()
	f.ssh = append(f.ssh, process)
	if f.forwarding {
		ready := newReadinessPTY(process)
		forwarder := &forwardingReadinessPTY{readinessPTY: ready, bindFailure: f.forwardBindFailure, unreachable: f.forwardUnreachable}
		f.forwarders = append(f.forwarders, forwarder)
		ready.finishOpen(nil)
		return forwarder
	}
	if f.typedPassword != "" {
		ready := newReadinessPTY(process)
		saver := &passwordSavingReadinessPTY{readinessPTY: ready, typed: &terminal.TypedPassword{
			Alias: alias, Binding: "binding-of-" + alias, Password: f.typedPassword,
		}}
		f.passwordSavers = append(f.passwordSavers, saver)
		ready.finishOpen(nil)
		return saver
	}
	if f.changedHostKey != nil {
		refused := &refusedReadinessPTY{readinessPTY: newReadinessPTY(process), change: *f.changedHostKey}
		refused.finishOpen(sshclient.ErrHostKeyChanged)
		process.exit(terminal.ExitInfo{Code: 255})
		return refused
	}
	if f.askingHostKey {
		asking := &askingReadinessPTY{readinessPTY: newReadinessPTY(process), question: &terminal.HostKeyQuestion{
			Alias: alias, HostName: "192.0.2.10", KeyType: "ssh-ed25519", Fingerprint: "SHA256:offered",
		}}
		f.asking = append(f.asking, asking)
		return asking
	}
	if f.asyncSSH {
		ready := newReadinessPTY(process)
		f.sshReady = append(f.sshReady, ready)
		return ready
	}
	return process
}

func TestTemporaryForwardRoutesStartListAndStopOneListener(t *testing.T) {
	for _, kind := range []string{"local", "remote"} {
		t.Run(kind, func(t *testing.T) {
			fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
			fixture.forwarding = true
			path := fixture.connectedSessionForwards(t)
			response, body := fixture.do(t, http.MethodPost, path, fmt.Sprintf(`{"kind":%q,"listenPort":18080,"destination":"db.internal:5432"}`, kind))
			if response.StatusCode != http.StatusCreated {
				t.Fatalf("start = %d: %s", response.StatusCode, body)
			}
			var listed api.TerminalSessionList
			if err := json.Unmarshal([]byte(body), &listed); err != nil {
				t.Fatal(err)
			}
			if len(listed.Sessions) != 1 || listed.Sessions[0].Forwards == nil || len(*listed.Sessions[0].Forwards) != 1 {
				t.Fatalf("sessions = %#v", listed.Sessions)
			}
			forward := (*listed.Sessions[0].Forwards)[0]
			if forward.Id == "" || forward.Kind != kind || forward.Listen != "127.0.0.1:18080" || !forward.Temporary {
				t.Fatalf("forward = %#v", forward)
			}

			response, body = fixture.do(t, http.MethodDelete, path+"/"+forward.Id, "")
			if response.StatusCode != http.StatusOK {
				t.Fatalf("stop = %d: %s", response.StatusCode, body)
			}
			listed = api.TerminalSessionList{}
			if err := json.Unmarshal([]byte(body), &listed); err != nil {
				t.Fatal(err)
			}
			if listed.Sessions[0].Forwards != nil && len(*listed.Sessions[0].Forwards) != 0 {
				t.Fatalf("forwards after stop = %#v", listed.Sessions[0].Forwards)
			}
		})
	}
}

// 待ち受けを開けなかった理由は、画面が訳す語を reason に、Go のエラーの文を補足として
// detail に入れて返す。
func TestTemporaryForwardBindFailureCarriesTheReasonWordAndTheDetail(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	fixture.forwarding = true
	fixture.forwardBindFailure = errors.New("listen tcp 127.0.0.1:18080: bind: address already in use")
	path := fixture.connectedSessionForwards(t)
	response, body := fixture.do(t, http.MethodPost, path, `{"kind":"local","listenPort":18080,"destination":"db.internal:5432"}`)
	var refused problemPayload
	if err := json.Unmarshal([]byte(body), &refused); err != nil {
		t.Fatal(err)
	}
	if response.StatusCode != http.StatusConflict || refused.Code != "terminal_forward_bind_failed" ||
		refused.Reason != terminal.ForwardProblemAddressInUse || !strings.Contains(refused.Detail, "address already in use") {
		t.Fatalf("start = %d: %s", response.StatusCode, body)
	}
}

func TestAForwardThatFailedIsStartedAgainOrRefusedWithTheReason(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	fixture.forwarding = true
	path := fixture.connectedSessionForwards(t)
	process := fixture.forwarders[0]
	process.forwards = []terminal.Forward{{
		ID: "pf-1", Kind: terminal.ForwardLocal, Listen: "127.0.0.1:18080", To: "db.internal:5432", Problem: terminal.ForwardProblemAddressInUse,
	}}

	process.bindFailure = errors.New("listen tcp 127.0.0.1:18080: bind: address already in use")
	response, body := fixture.do(t, http.MethodPost, path+"/pf-1/retry", "")
	var refused problemPayload
	if err := json.Unmarshal([]byte(body), &refused); err != nil {
		t.Fatal(err)
	}
	if response.StatusCode != http.StatusConflict || refused.Code != "terminal_forward_bind_failed" || refused.Reason != terminal.ForwardProblemAddressInUse {
		t.Fatalf("retry with the port still taken = %d: %s", response.StatusCode, body)
	}

	process.bindFailure = nil
	response, body = fixture.do(t, http.MethodPost, path+"/pf-1/retry", "")
	if response.StatusCode != http.StatusOK {
		t.Fatalf("retry = %d: %s", response.StatusCode, body)
	}
	var listed api.TerminalSessionList
	if err := json.Unmarshal([]byte(body), &listed); err != nil {
		t.Fatal(err)
	}
	want := api.TerminalForward{Id: "pf-1", Kind: "local", Listen: "127.0.0.1:18080", To: "db.internal:5432"}
	if forwards := listed.Sessions[0].Forwards; forwards == nil || !slices.Equal(*forwards, []api.TerminalForward{want}) {
		t.Fatalf("forwards after the retry = %#v", forwards)
	}

	if response, body = fixture.do(t, http.MethodPost, path+"/pf-9/retry", ""); response.StatusCode != http.StatusNotFound {
		t.Fatalf("retry of an unknown forward = %d: %s", response.StatusCode, body)
	}
}

// localhost のリンクを転送して開くときは、開く前に転送先へつないでみるよう求める。つなげなければ、画面が訳す理由の語を
// 付けて断る。求めない転送（ポート転送の画面で足すもの）は、これまでどおり確かめずに開く。
func TestACheckedForwardThatCannotReachItsDestinationIsRefusedWithTheReason(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	fixture.forwarding = true
	fixture.forwardUnreachable = terminal.ForwardProblemRemoteProhibited
	path := fixture.connectedSessionForwards(t)
	link := `{"kind":"local","listenPort":0,"destination":"localhost:5173"}`

	response, body := fixture.do(t, http.MethodPost, path+"?checkDestination=true", link)
	var refused problemPayload
	if err := json.Unmarshal([]byte(body), &refused); err != nil {
		t.Fatal(err)
	}
	if response.StatusCode != http.StatusConflict || refused.Code != "terminal_forward_unreachable" ||
		refused.Reason != terminal.ForwardProblemRemoteProhibited || !strings.Contains(refused.Detail, "administratively prohibited") {
		t.Fatalf("checked start = %d: %s", response.StatusCode, body)
	}
	if response, body = fixture.do(t, http.MethodPost, path, link); response.StatusCode != http.StatusCreated {
		t.Fatalf("unchecked start = %d: %s", response.StatusCode, body)
	}
	if response, body = fixture.do(t, http.MethodPost, path+"?checkDestination=maybe", link); response.StatusCode != http.StatusBadRequest {
		t.Fatalf("start with an unreadable checkDestination = %d: %s", response.StatusCode, body)
	}
	if checked := fixture.forwarders[0].checked; !slices.Equal(checked, []bool{true, false}) {
		t.Fatalf("checks asked of the session = %v, want the first only", checked)
	}
}

func TestTemporaryForwardRouteRejectsInvalidAndLocalShellRequests(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	id, _ := fixture.openShell(t)
	path := "/api/v1/terminal/sessions/" + id + "/forwards"
	for _, body := range []string{
		`{"kind":"unknown","listenPort":8080,"destination":"db:5432"}`,
		`{"kind":"remote","listenPort":8080}`,
		`{"kind":"remote","listenPort":0,"destination":"db:5432"}`,
		`{"kind":"local","listenPort":8080}`,
		`{"kind":"dynamic","listenPort":1080,"destination":"db:5432"}`,
	} {
		response, responseBody := fixture.do(t, http.MethodPost, path, body)
		if response.StatusCode != http.StatusBadRequest {
			t.Fatalf("request %s = %d: %s", body, response.StatusCode, responseBody)
		}
	}
	response, body := fixture.do(t, http.MethodPost, path, `{"kind":"dynamic","listenPort":1080}`)
	if response.StatusCode != http.StatusConflict || !strings.Contains(body, "terminal_forward_unavailable") {
		t.Fatalf("shell forward = %d: %s", response.StatusCode, body)
	}
}

func (f *terminalFixture) record(alias string) {
	f.mutex.Lock()
	defer f.mutex.Unlock()
	f.recorded = append(f.recorded, alias)
}

// newTerminalFixture starts the terminal routes. offered is what a previous
// engine left open, for the restore routes.
func newTerminalFixture(t *testing.T, limits terminal.Limits, offered ...terminalrestore.Session) *terminalFixture {
	t.Helper()
	starter := &scriptedStarter{}
	registry := &terminal.Registry{
		Start:  starter,
		Limits: func() terminal.Limits { return limits },
	}
	fixture := &terminalFixture{starter: starter, registry: registry, vault: newLockableVault()}
	sessions, _, err := session.NewManager(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	fixture.sessions = sessions
	if fixture.signedIn, _, err = sessions.JoinOrIssue("", ""); err != nil {
		t.Fatal(err)
	}

	// ハンドラは期待するオリジンと完全一致を求めるので、待ち受けるアドレスを
	// 先に確定させてからルートを登録する。
	server := httptest.NewUnstartedServer(nil)
	fixture.origin = "http://" + server.Listener.Addr().String()

	storageRoot, err := storage.NewWorkspace(storage.OSFileSystem{}, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	previous, err := terminalrestore.NewService(storageRoot)
	if err != nil {
		t.Fatal(err)
	}
	if err := previous.Save(offered); err != nil {
		t.Fatal(err)
	}
	restore, err := terminalrestore.NewService(storageRoot)
	if err != nil {
		t.Fatal(err)
	}
	fixture.restore = restore
	engine := echo.New()
	// Security の Middleware の代わりに、確かめ終えたサインインのセッションだけを要求に載せる。
	engine.Use(func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c *echo.Context) error {
			c.Set(SessionContextKey, fixture.signedIn.SessionID)
			return next(c)
		}
	})
	registerTerminalRoutes(engine, TerminalHandlers{
		Registry:       registry,
		Workspaces:     terminalworkspace.NewService(storageRoot, nil),
		RestoreOffers:  restore,
		Tickets:        &terminal.Tickets{},
		WatchLock:      fixture.vault.watch,
		WatchSession:   sessions.WatchRevocation,
		Shell:          func() (string, error) { return "/bin/zsh", nil },
		StartDirectory: func() string { return "/home/tester" },
		// SSH はプロセス内で通信する。この検査は PTY の継ぎ目を見ているので、
		// 開いたことだけを記録する接続で足りる。
		Connect: func(_ context.Context, alias string, _ terminal.Size) (terminal.Process, error) {
			return fixture.connect(alias), nil
		},
		Connected:       fixture.record,
		TypedPasswords:  &fixture.typedAnswers,
		ExpectedOrigin:  fixture.origin,
		RestartPrograms: fixture.restartPrograms.Load,
	})
	server.Config.Handler = engine
	server.Start()
	fixture.server = server
	t.Cleanup(func() {
		fixture.server.Close()
		registry.BeginShutdown()
		_ = registry.Wait()
	})
	return fixture
}

func (f *terminalFixture) do(t *testing.T, method, path string, body string) (*http.Response, string) {
	t.Helper()
	var reader io.Reader
	if body != "" {
		reader = strings.NewReader(body)
	}
	request, err := http.NewRequest(method, f.server.URL+path, reader)
	if err != nil {
		t.Fatal(err)
	}
	if body != "" {
		request.Header.Set("Content-Type", "application/json")
	}
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = response.Body.Close() }()
	contents, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatal(err)
	}
	return response, string(contents)
}

// connectedSessionForwards は、SSH のセッションを一本開いてつながるのを待ち、その転送の操作のパスを返す。
func (f *terminalFixture) connectedSessionForwards(t *testing.T) string {
	t.Helper()
	response, body := f.do(t, http.MethodPost, "/api/v1/terminal/sessions", `{"kind":"ssh","alias":"bastion"}`)
	if response.StatusCode != http.StatusCreated {
		t.Fatalf("open = %d: %s", response.StatusCode, body)
	}
	var opened api.OpenTerminalSessionResponse
	if err := json.Unmarshal([]byte(body), &opened); err != nil {
		t.Fatal(err)
	}
	// 開く要求の答えは、つながる前に返る。
	testwait.Until(t, func() bool {
		session, ok := f.registry.Lookup(opened.Session.Id)
		return ok && session.View().State == terminal.StateConnected
	})
	return "/api/v1/terminal/sessions/" + opened.Session.Id + "/forwards"
}

// openShell はローカルシェルを一本開き、その ID とチケットを返す。
func (f *terminalFixture) openShell(t *testing.T) (string, string) {
	t.Helper()
	response, body := f.do(t, http.MethodPost, "/api/v1/terminal/sessions", `{"kind":"shell"}`)
	if response.StatusCode != http.StatusCreated {
		t.Fatalf("open = %d: %s", response.StatusCode, body)
	}
	var opened api.OpenTerminalSessionResponse
	if err := json.Unmarshal([]byte(body), &opened); err != nil {
		t.Fatal(err)
	}
	return opened.Session.Id, opened.StreamTicket
}

func (f *terminalFixture) dial(t *testing.T, ticket string) (*websocket.Conn, *http.Response) {
	t.Helper()
	url := strings.Replace(f.server.URL, "http://", "ws://", 1) + StreamPath + "?ticket=" + ticket
	connection, response, err := websocket.Dial(context.Background(), url, &websocket.DialOptions{
		HTTPHeader: http.Header{"Origin": []string{f.origin}},
	})
	if err != nil {
		return nil, response
	}
	t.Cleanup(func() { _ = connection.CloseNow() })
	return connection, response
}

func TestOpeningASessionReturnsATicketAndListsIt(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})

	id, ticket := fixture.openShell(t)
	if id == "" || ticket == "" {
		t.Fatalf("id = %q, ticket = %q", id, ticket)
	}

	response, body := fixture.do(t, http.MethodGet, "/api/v1/terminal/sessions", "")
	if response.StatusCode != http.StatusOK {
		t.Fatalf("list = %d: %s", response.StatusCode, body)
	}
	var listed api.TerminalSessionList
	if err := json.Unmarshal([]byte(body), &listed); err != nil {
		t.Fatal(err)
	}
	if len(listed.Sessions) != 1 || listed.Sessions[0].Id != id {
		t.Fatalf("sessions = %#v", listed.Sessions)
	}
	if listed.Sessions[0].Kind != api.TerminalSessionKindShell || listed.Sessions[0].Alias != nil {
		t.Fatalf("a local shell is not an ssh connection: %#v", listed.Sessions[0])
	}
	if listed.Sessions[0].State != api.TerminalSessionState("connected") || listed.Sessions[0].Problem != "" {
		t.Fatalf("state/problem = %q/%q", listed.Sessions[0].State, listed.Sessions[0].Problem)
	}
	if listed.MaxSessions != 4 {
		t.Fatalf("maxSessions = %d", listed.MaxSessions)
	}

	// ローカルシェルはログインシェルとして起動する。そう伝える手段は OS ごとに
	// 違うので、表明も分けてある。
	opened := fixture.starter.opened()
	if len(opened) != 1 {
		t.Fatalf("command = %#v", opened)
	}
	assertOpenedAsALoginShell(t, opened[0])

	// 始まる場所は設定が決める。継ぐと、エンジンを起動したものが
	// たまたま居た場所でシェルが始まる。デスクトップのネイティブ層から起動すれば
	// そのターミナルの作業ディレクトリ、launchd から起動すれば `/`。ユーザーはそのどれも選んでいない。
	if opened[0].Dir != "/home/tester" {
		t.Fatalf("the shell started in %q, want the home directory", opened[0].Dir)
	}
}

// 上限に達した状態で開こうとした要求は拒否する。暗黙に古いセッションを
// 閉じることはしない。
func TestOpeningPastTheLimitIsRefusedAndClosesNothing(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 2, Scrollback: 1 << 12})

	first, _ := fixture.openShell(t)
	second, _ := fixture.openShell(t)

	response, body := fixture.do(t, http.MethodPost, "/api/v1/terminal/sessions", `{"kind":"shell"}`)
	if response.StatusCode != http.StatusConflict {
		t.Fatalf("the third open = %d: %s", response.StatusCode, body)
	}
	if !strings.Contains(body, "terminal_session_limit") {
		t.Fatalf("problem = %s", body)
	}
	for _, id := range []string{first, second} {
		if session, ok := fixture.registry.Lookup(id); !ok || !session.Live() {
			t.Fatalf("the refusal closed session %q", id)
		}
	}
}

func TestOpeningAnSSHSessionNeedsASafeAlias(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})

	for name, body := range map[string]string{
		"no alias":     `{"kind":"ssh"}`,
		"unsafe alias": `{"kind":"ssh","alias":"-oProxyCommand=id"}`,
		"unknown kind": `{"kind":"telnet"}`,
	} {
		t.Run(name, func(t *testing.T) {
			response, contents := fixture.do(t, http.MethodPost, "/api/v1/terminal/sessions", body)
			if response.StatusCode != http.StatusBadRequest {
				t.Fatalf("status = %d: %s", response.StatusCode, contents)
			}
		})
	}
	if opened := fixture.starter.opened(); len(opened) != 0 {
		t.Fatalf("a refused request still opened %#v", opened)
	}
}

// SFTP で開いているフォルダの名前は接続先が決める。制御文字は PTY の行編集を
// 操作するので、cd の行に書く前に断る。
func TestOpeningATerminalInAFolderWhoseNameHasControlCharactersIsRefused(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})

	for name, character := range map[string]string{
		"Ctrl-U erases the cd line": `\u0015`,
		"Ctrl-C interrupts it":      `\u0003`,
		"ESC starts a sequence":     `\u001b`,
		"DEL erases a character":    `\u007f`,
	} {
		t.Run(name, func(t *testing.T) {
			body := `{"kind":"ssh","alias":"bastion","cwd":"/srv/a` + character + `id"}`
			response, contents := fixture.do(t, http.MethodPost, "/api/v1/terminal/sessions", body)
			if response.StatusCode != http.StatusBadRequest || !strings.Contains(contents, "remote_working_directory_unsupported") {
				t.Fatalf("status = %d: %s", response.StatusCode, contents)
			}
		})
	}
	if opened := fixture.starter.opened(); len(opened) != 0 {
		t.Fatalf("a refused folder still opened %#v", opened)
	}
}

func TestASuccessfulSSHSessionIsRecordedAfterItCanBeStreamed(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	response, body := fixture.do(t, http.MethodPost, "/api/v1/terminal/sessions", `{"kind":"ssh","alias":"bastion"}`)
	if response.StatusCode != http.StatusCreated {
		t.Fatalf("open = %d: %s", response.StatusCode, body)
	}
	fixture.mutex.Lock()
	defer fixture.mutex.Unlock()
	if len(fixture.recorded) != 1 || fixture.recorded[0] != "bastion" {
		t.Fatalf("recorded = %#v", fixture.recorded)
	}
}

func TestAsynchronousSSHIsNotRecordedOrConnectedBeforeReady(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	fixture.asyncSSH = true
	response, body := fixture.do(t, http.MethodPost, "/api/v1/terminal/sessions", `{"kind":"ssh","alias":"bastion"}`)
	if response.StatusCode != http.StatusCreated {
		t.Fatalf("open = %d: %s", response.StatusCode, body)
	}
	var opened api.OpenTerminalSessionResponse
	if err := json.Unmarshal([]byte(body), &opened); err != nil {
		t.Fatal(err)
	}
	if opened.Session.State != api.TerminalSessionState("connecting") {
		t.Fatalf("initial state = %q, want connecting", opened.Session.State)
	}
	fixture.mutex.Lock()
	if len(fixture.recorded) != 0 {
		t.Fatalf("recorded before Ready = %#v", fixture.recorded)
	}
	ready := fixture.sshReady[0]
	fixture.mutex.Unlock()

	ready.finishOpen(nil)
	testwait.Until(t, func() bool {
		fixture.mutex.Lock()
		defer fixture.mutex.Unlock()
		return len(fixture.recorded) == 1 && fixture.recorded[0] == "bastion"
	})
	testwait.Until(t, func() bool {
		session, ok := fixture.registry.Lookup(opened.Session.Id)
		return ok && session.View().State == terminal.StateConnected
	})
}

func TestDescribeSessionIncludesSSHConnectionProgress(t *testing.T) {
	described := describeSession(terminal.View{
		ID: "one", Kind: terminal.KindSSH, Alias: "destination", Title: "destination",
		Started: time.Now(), State: terminal.StateConnecting,
		Progress: &terminal.ConnectionProgress{
			Phase: terminal.ConnectionAuthenticating, Alias: "bastion", HostName: "192.0.2.10",
			User: "ops", Hop: 1, Hops: 2,
		},
	})
	if described.Progress == nil || described.Progress.Phase != api.Authenticating ||
		described.Progress.Alias != "bastion" || described.Progress.Hop != 1 || described.Progress.Hops != 2 {
		t.Fatalf("progress = %+v", described.Progress)
	}
}

func TestDescribedSessionNamesItsProgramAndTheFolderToDim(t *testing.T) {
	described := describeSession(terminal.View{
		ID: "one", Kind: terminal.KindShell, Title: "vim ~/src", Started: time.Now(), State: terminal.StateConnected,
		Presentation: terminal.Presentation{
			DisplayTitle: "vim ~/src", TitleSource: terminal.TitleProgram, Program: "vim", Directory: "~/src",
		},
	})
	presentation := described.Presentation
	if presentation.TitleSource != api.Program || presentation.Program == nil ||
		*presentation.Program != "vim" || presentation.Directory == nil || *presentation.Directory != "~/src" {
		t.Fatalf("presentation = %+v", presentation)
	}
	unknown := describeSession(terminal.View{ID: "two", Kind: terminal.KindSSH, Title: "r100", Started: time.Now()})
	if unknown.Presentation.Program != nil || unknown.Presentation.Directory != nil {
		t.Fatalf("presentation without a known program = %+v", unknown.Presentation)
	}
}

func TestAHostKeyQuestionIsListedAndAnsweredFromTheAPI(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	fixture.askingHostKey = true
	response, body := fixture.do(t, http.MethodPost, "/api/v1/terminal/sessions", `{"kind":"ssh","alias":"web-01"}`)
	if response.StatusCode != http.StatusCreated {
		t.Fatalf("open = %d: %s", response.StatusCode, body)
	}
	var opened api.OpenTerminalSessionResponse
	if err := json.Unmarshal([]byte(body), &opened); err != nil {
		t.Fatal(err)
	}
	_, body = fixture.do(t, http.MethodGet, "/api/v1/terminal/sessions", "")
	var listed api.TerminalSessionList
	if err := json.Unmarshal([]byte(body), &listed); err != nil {
		t.Fatal(err)
	}
	if question := listed.Sessions[0].HostKeyQuestion; question == nil || question.Alias != "web-01" ||
		question.KeyType != "ssh-ed25519" || question.Fingerprint != "SHA256:offered" {
		t.Fatalf("question = %+v", question)
	}
	if awaiting := listed.Sessions[0].AwaitingPrompt; awaiting == nil || !*awaiting {
		t.Fatalf("awaitingPrompt = %v", awaiting)
	}

	path := "/api/v1/terminal/sessions/" + opened.Session.Id + "/host-key"
	// A button left over from another key (the previous hop of a ProxyJump) answers nothing.
	response, body = fixture.do(t, http.MethodPost, path, `{"fingerprint":"SHA256:another","accept":true}`)
	if response.StatusCode != http.StatusConflict || !strings.Contains(body, "terminal_no_host_key_question") {
		t.Fatalf("answer about another key = %d: %s", response.StatusCode, body)
	}
	// An answer without accept is not read as a no.
	response, _ = fixture.do(t, http.MethodPost, path, `{"fingerprint":"SHA256:offered"}`)
	if response.StatusCode != http.StatusBadRequest {
		t.Fatalf("answer without accept = %d", response.StatusCode)
	}
	fixture.mutex.Lock()
	asking := fixture.asking[0]
	fixture.mutex.Unlock()
	// The registry waits for the connection to finish before the fixture can shut it down.
	t.Cleanup(func() { asking.finishOpen(nil) })
	if len(asking.answers) != 0 {
		t.Fatalf("answered before the right answer: %v", asking.answers)
	}

	response, body = fixture.do(t, http.MethodPost, path, `{"fingerprint":"SHA256:offered","accept":true}`)
	if response.StatusCode != http.StatusOK {
		t.Fatalf("answer = %d: %s", response.StatusCode, body)
	}
	var answered api.TerminalSessionList
	if err := json.Unmarshal([]byte(body), &answered); err != nil {
		t.Fatal(err)
	}
	if len(asking.answers) != 1 || !asking.answers[0] || answered.Sessions[0].HostKeyQuestion != nil {
		t.Fatalf("answers = %v, question after = %+v", asking.answers, answered.Sessions[0].HostKeyQuestion)
	}
	response, _ = fixture.do(t, http.MethodPost, "/api/v1/terminal/sessions/absent/host-key", `{"fingerprint":"SHA256:offered","accept":true}`)
	if response.StatusCode != http.StatusNotFound {
		t.Fatalf("answer for an unknown session = %d", response.StatusCode)
	}
}

// changedMirageKey は、保存済みの鍵と違う鍵を提示した接続先の、2つの鍵である。
var changedMirageKey = terminal.HostKeyChange{
	Alias: "mirage", HostName: "192.0.2.10",
	Offered: terminal.OfferedHostKey{Type: "ssh-ed25519", Fingerprint: "SHA256:offered"},
	Saved: []terminal.SavedHostKey{{
		Path: "/home/ops/.ssh/known_hosts", Line: 12, Digest: "sha256:line", Hosts: []string{"192.0.2.10"},
		Key: terminal.OfferedHostKey{Type: "ssh-ed25519", Fingerprint: "SHA256:saved"}, Deletable: true,
	}},
}

// refuseHostKey は、このあとの SSH の接続が変わったホスト鍵で断られるかを決める。nil なら断られない。
func (f *terminalFixture) refuseHostKey(change *terminal.HostKeyChange) {
	f.mutex.Lock()
	defer f.mutex.Unlock()
	f.changedHostKey = change
}

func openMirage(t *testing.T, fixture *terminalFixture) string {
	t.Helper()
	response, body := fixture.do(t, http.MethodPost, "/api/v1/terminal/sessions", `{"kind":"ssh","alias":"mirage"}`)
	if response.StatusCode != http.StatusCreated {
		t.Fatalf("open = %d: %s", response.StatusCode, body)
	}
	var opened api.OpenTerminalSessionResponse
	if err := json.Unmarshal([]byte(body), &opened); err != nil {
		t.Fatal(err)
	}
	return opened.Session.Id
}

// listedOnceExited は、セッションが終わるのを待って、一覧に出るそのセッションを返す。
func listedOnceExited(t *testing.T, fixture *terminalFixture, id string) api.TerminalSession {
	t.Helper()
	testwait.Until(t, func() bool {
		session, ok := fixture.registry.Lookup(id)
		return ok && session.View().State == terminal.StateExited
	})
	return onlyListedSession(t, fixture)
}

func onlyListedSession(t *testing.T, fixture *terminalFixture) api.TerminalSession {
	t.Helper()
	_, body := fixture.do(t, http.MethodGet, "/api/v1/terminal/sessions", "")
	var list api.TerminalSessionList
	if err := json.Unmarshal([]byte(body), &list); err != nil || len(list.Sessions) != 1 {
		t.Fatalf("sessions = %s (%v), want one", body, err)
	}
	return list.Sessions[0]
}

func reconnectSession(t *testing.T, fixture *terminalFixture, id string) {
	t.Helper()
	if response, body := fixture.do(t, http.MethodPost, "/api/v1/terminal/sessions/"+id+"/reconnect", ""); response.StatusCode != http.StatusOK {
		t.Fatalf("reconnect = %d: %s", response.StatusCode, body)
	}
}

func TestASessionRefusedForAChangedHostKeyListsTheKeysUntilItConnects(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	fixture.refuseHostKey(&changedMirageKey)
	id := openMirage(t, fixture)

	change := listedOnceExited(t, fixture, id).HostKeyChange
	if change == nil || change.Alias != "mirage" || change.Fingerprint != "SHA256:offered" || len(change.SavedKeys) != 1 {
		t.Fatalf("change = %+v", change)
	}
	if saved := change.SavedKeys[0]; saved.Line != 12 || saved.Digest != "sha256:line" || saved.Fingerprint != "SHA256:saved" || !saved.Deletable {
		t.Errorf("saved key = %+v", saved)
	}

	// 古い鍵を残したまま再接続すると、また断られる。確かめる鍵は、そのたびに出す。
	reconnectSession(t, fixture, id)
	if again := listedOnceExited(t, fixture, id); again.HostKeyChange == nil {
		t.Error("a reconnect refused for the same key does not report the change")
	}

	fixture.refuseHostKey(nil)
	reconnectSession(t, fixture, id)
	if connected := onlyListedSession(t, fixture); connected.HostKeyChange != nil {
		t.Errorf("a reconnected session still reports the change: %+v", connected.HostKeyChange)
	}
}

// サーバーを作り直すと、つながっていたセッションが切れ、自動再接続が新しい鍵に出会う。
func TestAnAutomaticReconnectStoppedByAChangedHostKeyListsTheKeys(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	fixture.registry.ReconnectDelay = func(int) time.Duration { return 0 }
	id := openMirage(t, fixture)
	fixture.refuseHostKey(&changedMirageKey)
	fixture.mutex.Lock()
	connected := fixture.ssh[0]
	fixture.mutex.Unlock()
	connected.exit(terminal.ExitInfo{Code: terminal.ExitCodeUnknown, TransportLost: true})

	stopped := listedOnceExited(t, fixture, id)
	if stopped.Problem != "host_key_changed" || stopped.HostKeyChange == nil {
		t.Errorf("session = problem %q, change %+v, want the changed key", stopped.Problem, stopped.HostKeyChange)
	}
}

func TestExitedSSHSessionCanBeExplicitlyReconnectedInPlace(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	response, body := fixture.do(t, http.MethodPost, "/api/v1/terminal/sessions", `{"kind":"ssh","alias":"bastion"}`)
	if response.StatusCode != http.StatusCreated {
		t.Fatalf("open = %d: %s", response.StatusCode, body)
	}
	var opened api.OpenTerminalSessionResponse
	if err := json.Unmarshal([]byte(body), &opened); err != nil {
		t.Fatal(err)
	}
	fixture.mutex.Lock()
	first := fixture.ssh[0]
	fixture.mutex.Unlock()
	first.feed("before manual reconnect\r\n")
	testwait.Until(t, func() bool {
		session, ok := fixture.registry.Lookup(opened.Session.Id)
		return ok && strings.Contains(string(snapshotOf(session)), "before manual reconnect")
	})
	first.exit(terminal.ExitInfo{Code: 255})
	testwait.Until(t, func() bool {
		session, ok := fixture.registry.Lookup(opened.Session.Id)
		return ok && session.Exit() != nil
	})

	response, body = fixture.do(t, http.MethodPost, "/api/v1/terminal/sessions/"+opened.Session.Id+"/reconnect", "")
	if response.StatusCode != http.StatusOK {
		t.Fatalf("reconnect = %d: %s", response.StatusCode, body)
	}
	var listed api.TerminalSessionList
	if err := json.Unmarshal([]byte(body), &listed); err != nil {
		t.Fatal(err)
	}
	if len(listed.Sessions) != 1 || listed.Sessions[0].Id != opened.Session.Id ||
		listed.Sessions[0].State != api.TerminalSessionState("connected") || listed.Sessions[0].Exited != nil {
		t.Fatalf("sessions after reconnect = %#v", listed.Sessions)
	}
	fixture.mutex.Lock()
	if len(fixture.connected) != 2 || fixture.connected[1] != "bastion" {
		t.Fatalf("connections = %#v", fixture.connected)
	}
	second := fixture.ssh[1]
	fixture.mutex.Unlock()

	ticket := fixture.newTicket(t, opened.Session.Id)
	connection, _ := fixture.dial(t, ticket)
	if connection == nil {
		t.Fatal("the reconnected stream was unavailable")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	replay := readReplayNotice(t, connection, ctx)
	if replay.Start != 0 || replay.Next == 0 {
		t.Fatalf("replay notice = %#v", replay)
	}
	kind, payload, err := connection.Read(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if kind != websocket.MessageBinary || !strings.Contains(string(payload), "before manual reconnect") ||
		!strings.Contains(string(payload), "新しいシェル") {
		t.Fatalf("replayed = %v %q", kind, payload)
	}
	second.exit(terminal.ExitInfo{})
}

func TestAutomaticReconnectCanBeStoppedFromTheAPI(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	fixture.registry.ReconnectDelay = func(int) time.Duration { return time.Hour }
	response, body := fixture.do(t, http.MethodPost, "/api/v1/terminal/sessions", `{"kind":"ssh","alias":"bastion"}`)
	if response.StatusCode != http.StatusCreated {
		t.Fatalf("open = %d: %s", response.StatusCode, body)
	}
	var opened api.OpenTerminalSessionResponse
	if err := json.Unmarshal([]byte(body), &opened); err != nil {
		t.Fatal(err)
	}
	path := "/api/v1/terminal/sessions/" + opened.Session.Id + "/reconnect/stop"
	response, body = fixture.do(t, http.MethodPost, path, "")
	if response.StatusCode != http.StatusConflict || !strings.Contains(body, "terminal_not_reconnecting") {
		t.Fatalf("stop while connected = %d: %s", response.StatusCode, body)
	}
	fixture.mutex.Lock()
	first := fixture.ssh[0]
	fixture.mutex.Unlock()
	first.exit(terminal.ExitInfo{Code: terminal.ExitCodeUnknown, TransportLost: true})
	testwait.Until(t, func() bool {
		session, ok := fixture.registry.Lookup(opened.Session.Id)
		return ok && session.View().State == terminal.StateReconnecting
	})

	response, body = fixture.do(t, http.MethodPost, path, "")
	if response.StatusCode != http.StatusOK {
		t.Fatalf("stop = %d: %s", response.StatusCode, body)
	}
	var listed api.TerminalSessionList
	if err := json.Unmarshal([]byte(body), &listed); err != nil {
		t.Fatal(err)
	}
	if len(listed.Sessions) != 1 || listed.Sessions[0].State != api.TerminalSessionState("exited") ||
		listed.Sessions[0].Problem != "reconnect_stopped" || listed.Sessions[0].Reconnect != nil {
		t.Fatalf("sessions after stop = %#v", listed.Sessions)
	}
	// The connection, not the program, ended; the screen says so instead of exit code -1.
	if exited := listed.Sessions[0].Exited; exited == nil || exited.ConnectionLost == nil || !*exited.ConnectionLost {
		t.Fatalf("exit after the connection was lost = %#v", exited)
	}
	response, _ = fixture.do(t, http.MethodPost, "/api/v1/terminal/sessions/absent/reconnect/stop", "")
	if response.StatusCode != http.StatusNotFound {
		t.Fatalf("stop of an unknown session = %d", response.StatusCode)
	}
}

func TestTheStreamSaysWhenAReconnectReplacedTheShell(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	fixture.registry.ReconnectDelay = func(int) time.Duration { return 0 }
	response, body := fixture.do(t, http.MethodPost, "/api/v1/terminal/sessions", `{"kind":"ssh","alias":"bastion"}`)
	if response.StatusCode != http.StatusCreated {
		t.Fatalf("open = %d: %s", response.StatusCode, body)
	}
	var opened api.OpenTerminalSessionResponse
	if err := json.Unmarshal([]byte(body), &opened); err != nil {
		t.Fatal(err)
	}
	connection, _ := fixture.dial(t, fixture.newTicket(t, opened.Session.Id))
	if connection == nil {
		t.Fatal("the stream was unavailable")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	readReplayNotice(t, connection, ctx)

	fixture.mutex.Lock()
	first := fixture.ssh[0]
	fixture.mutex.Unlock()
	first.exit(terminal.ExitInfo{Code: terminal.ExitCodeUnknown, TransportLost: true})

	// The notices about the lost connection arrive as output first; the
	// replacement is a control message of its own.
	for {
		kind, payload, err := connection.Read(ctx)
		if err != nil {
			t.Fatalf("no replacement notice before the stream ended: %v", err)
		}
		if kind != websocket.MessageText {
			continue
		}
		if string(payload) != `{"shellReplaced":{}}` {
			t.Fatalf("control message = %s, want the shell replacement", payload)
		}
		break
	}
	fixture.mutex.Lock()
	replacement := len(fixture.ssh)
	fixture.mutex.Unlock()
	if replacement < 2 {
		t.Fatalf("the replacement was announced before a new shell was opened (%d shells)", replacement)
	}
}

func TestTheStreamSaysWhetherTheConversationIsWatchedWhenTheBrowserAsks(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	response, body := fixture.do(t, http.MethodPost, "/api/v1/terminal/sessions", `{"kind":"ssh","alias":"bastion"}`)
	if response.StatusCode != http.StatusCreated {
		t.Fatalf("open = %d: %s", response.StatusCode, body)
	}
	var opened api.OpenTerminalSessionResponse
	if err := json.Unmarshal([]byte(body), &opened); err != nil {
		t.Fatal(err)
	}
	connection, _ := fixture.dial(t, fixture.newTicket(t, opened.Session.Id))
	if connection == nil {
		t.Fatal("the stream was unavailable")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	readReplayNotice(t, connection, ctx)

	if err := connection.Write(ctx, websocket.MessageText, []byte(`{"watchConversation":true}`)); err != nil {
		t.Fatal(err)
	}
	// この接続の前面に Claude Code はいないので、記録は見ていない。ブラウザは自分で聞き直す。
	for {
		kind, payload, err := connection.Read(ctx)
		if err != nil {
			t.Fatalf("no conversation notice before the stream ended: %v", err)
		}
		if kind != websocket.MessageText {
			continue
		}
		if string(payload) != `{"conversation":{"watched":false}}` {
			t.Fatalf("control message = %s, want the conversation notice", payload)
		}
		break
	}
}

func TestExplicitReconnectRefusesALocalShell(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	id, _ := fixture.openShell(t)
	fixture.starter.last().exit(terminal.ExitInfo{})
	testwait.Until(t, func() bool {
		session, ok := fixture.registry.Lookup(id)
		return ok && session.Exit() != nil
	})
	response, body := fixture.do(t, http.MethodPost, "/api/v1/terminal/sessions/"+id+"/reconnect", "")
	if response.StatusCode != http.StatusConflict || !strings.Contains(body, "terminal_reconnect_unavailable") {
		t.Fatalf("local reconnect = %d: %s", response.StatusCode, body)
	}
}

func TestClosingForceStopsAndForgetsInOneRequest(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	id, _ := fixture.openShell(t)
	session, ok := fixture.registry.Lookup(id)
	if !ok {
		t.Fatal("the opened session disappeared")
	}

	response, body := fixture.do(t, http.MethodDelete, "/api/v1/terminal/sessions/"+id, "")
	if response.StatusCode != http.StatusOK {
		t.Fatalf("close = %d: %s", response.StatusCode, body)
	}
	if _, ok := fixture.registry.Lookup(id); ok {
		t.Fatal("the closed session remained in the list")
	}
	// 強制停止後のpump回収まで確認し、一覧だけを先に消してprocessを漏らしていない
	// ことを保証する。
	select {
	case <-session.Done():
	case <-time.After(30 * time.Second):
		t.Fatal("the session pump did not finish after force close")
	}
	if session.Exit() == nil {
		t.Fatal("the finished session has no exit status")
	}

	if response, _ := fixture.do(t, http.MethodDelete, "/api/v1/terminal/sessions/"+id, ""); response.StatusCode != http.StatusNotFound {
		t.Fatalf("closing a missing session = %d, want 404", response.StatusCode)
	}
}

// チケットは使い捨てである。二度目も、別のユーザーが考えた値も、アップグレードせずに
// 403 を返す。101 を返してから閉じると、拒否の理由が「接続できたのに切れた」と
// 区別できなくなる。
func TestTheStreamRefusesAnythingButOneFreshTicket(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	_, ticket := fixture.openShell(t)

	connection, _ := fixture.dial(t, ticket)
	if connection == nil {
		t.Fatal("a fresh ticket was refused")
	}
	_ = connection.CloseNow()

	for name, presented := range map[string]string{
		"already spent": ticket,
		"invented":      strings.Repeat("A", 43),
		"empty":         "",
	} {
		t.Run(name, func(t *testing.T) {
			connection, response := fixture.dial(t, presented)
			if connection != nil {
				t.Fatal("the upgrade was accepted")
			}
			if response == nil || response.StatusCode != http.StatusForbidden {
				t.Fatalf("response = %#v, want 403", response)
			}
		})
	}
}

func TestAStreamTicketValidatesAndBindsItsReplayCursor(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	id, _ := fixture.openShell(t)

	for _, test := range []struct {
		cursor string
		status int
		code   string
	}{
		{cursor: "not-a-number", status: http.StatusBadRequest, code: "invalid_terminal_cursor"},
		{cursor: "1", status: http.StatusConflict, code: "terminal_cursor_ahead"},
	} {
		response, body := fixture.do(t, http.MethodPost,
			"/api/v1/terminal/sessions/"+id+"/stream?cursor="+test.cursor, "")
		if response.StatusCode != test.status || !strings.Contains(body, test.code) {
			t.Fatalf("cursor %q = %d %s, want %d %s", test.cursor, response.StatusCode, body, test.status, test.code)
		}
	}
}

func TestTheStreamRefusesAnotherOrigin(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	_, ticket := fixture.openShell(t)

	url := strings.Replace(fixture.server.URL, "http://", "ws://", 1) +
		StreamPath + "?ticket=" + ticket
	connection, response, err := websocket.Dial(context.Background(), url, &websocket.DialOptions{
		HTTPHeader: http.Header{"Origin": []string{"https://evil.example"}},
	})
	if err == nil {
		_ = connection.CloseNow()
		t.Fatal("a cross-origin upgrade was accepted")
	}
	if response == nil || response.StatusCode != http.StatusForbidden {
		t.Fatalf("response = %#v, want 403", response)
	}
}

// バイナリフレームは PTY の生バイト列である。base64 を挟まない。
func TestTheStreamCarriesOutputKeystrokesAndTheExit(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	id, ticket := fixture.openShell(t)
	process := fixture.starter.last()

	connection, _ := fixture.dial(t, ticket)
	if connection == nil {
		t.Fatal("the stream refused a fresh ticket")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	replay := readReplayNotice(t, connection, ctx)
	if replay.Start != 0 || replay.Next != 0 || replay.Truncated {
		t.Fatalf("initial replay notice = %#v", replay)
	}

	process.feed("hello from the pty\r\n")
	kind, payload, err := connection.Read(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if kind != websocket.MessageBinary || string(payload) != "hello from the pty\r\n" {
		t.Fatalf("frame = %v %q", kind, payload)
	}

	// 打鍵はそのまま PTY へ。
	if err := connection.Write(ctx, websocket.MessageBinary, []byte("echo hi\r")); err != nil {
		t.Fatal(err)
	}
	testwait.Until(t, func() bool { return process.keystrokes() == "echo hi\r" })

	// 終了はテキストフレームで届く。
	process.exit(terminal.ExitInfo{Code: 42})
	for {
		kind, payload, err = connection.Read(ctx)
		if err != nil {
			t.Fatalf("the exit never arrived: %v", err)
		}
		if kind != websocket.MessageText {
			continue
		}
		var message struct {
			Exit struct {
				Code   int    `json:"code"`
				Signal string `json:"signal"`
			} `json:"exit"`
		}
		if err := json.Unmarshal(payload, &message); err != nil {
			t.Fatal(err)
		}
		if message.Exit.Code != 42 {
			t.Fatalf("exit = %#v", message.Exit)
		}
		break
	}

	// 終了しても一覧に残る。ssh が接続できなかった理由が読めるのはそこだけである。
	_, body := fixture.do(t, http.MethodGet, "/api/v1/terminal/sessions", "")
	var listed api.TerminalSessionList
	if err := json.Unmarshal([]byte(body), &listed); err != nil {
		t.Fatal(err)
	}
	if len(listed.Sessions) != 1 || listed.Sessions[0].Id != id || listed.Sessions[0].Exited == nil {
		t.Fatalf("sessions = %#v", listed.Sessions)
	}
	if listed.Sessions[0].Exited.Code != 42 || listed.Sessions[0].Exited.ConnectionLost != nil {
		t.Fatalf("exit = %#v", listed.Sessions[0].Exited)
	}
	if listed.Sessions[0].State != api.TerminalSessionState("exited") {
		t.Fatalf("state = %q, want exited", listed.Sessions[0].State)
	}
}

// WebSocket が切れてもセッションは死なない。同じ ID へ新しいチケットで
// 接続し直せ、そのとき先にスクロールバックが再生される。
func TestReattachingReplaysTheScrollbackAndKeepsTheSessionAlive(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	id, ticket := fixture.openShell(t)
	process := fixture.starter.last()

	connection, _ := fixture.dial(t, ticket)
	if connection == nil {
		t.Fatal("the stream refused a fresh ticket")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	initial := readReplayNotice(t, connection, ctx)
	if initial.Start != 0 || initial.Next != 0 || initial.Truncated {
		t.Fatalf("initial replay notice = %#v", initial)
	}

	process.feed("first line\r\n")
	_, first, err := connection.Read(ctx)
	if err != nil {
		t.Fatal(err)
	}
	// タブを閉じるのに相当する。
	_ = connection.CloseNow()

	process.feed("while detached\r\n")
	session, ok := fixture.registry.Lookup(id)
	if !ok || !session.Live() {
		t.Fatal("closing the socket killed the session")
	}
	// feed は擬似 PTY の読み取り待ちへ出力を渡すだけなので、pump がそれを
	// scrollback へ格納する前に再接続するとライブ出力として次のフレームへ届く。
	// このテストは「切断中に蓄えた scrollback の再生」を検査するため、格納を待つ。
	testwait.Until(t, func() bool {
		return strings.Contains(string(snapshotOf(session)), "while detached")
	})

	// 新しいチケットで接続し直す。リロードしたページにはチケットが残っていない。
	fresh := fixture.newTicket(t, id, uint64(len(first)))
	again, _ := fixture.dial(t, fresh)
	if again == nil {
		t.Fatal("the reattach was refused")
	}
	replay := readReplayNotice(t, again, ctx)
	if replay.Start != uint64(len(first)) || replay.Truncated {
		t.Fatalf("reattach replay notice = %#v", replay)
	}
	kind, payload, err := again.Read(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if kind != websocket.MessageBinary {
		t.Fatalf("the replay was not a binary frame: %v", kind)
	}
	if replayed := string(payload); strings.Contains(replayed, "first line") ||
		!strings.Contains(replayed, "while detached") {
		t.Fatalf("replay = %q, want only output written while detached", replayed)
	}
}

// ブラウザが解析し終えたと知らせた量より unacknowledgedOutputLimit 先までしか
// 送らない。待つあいだに再生バッファから押し出された出力は、知らせを送ってから
// 飛ばし、つながりは落とさない。落とすと、張り直しを待つあいだの打鍵が届かない。
func TestTheStreamWaitsForTheBrowserAndSkipsWhatTheBufferLostMeanwhile(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: terminal.MinScrollback})
	id, ticket := fixture.openShell(t)
	process := fixture.starter.last()
	session, _ := fixture.registry.Lookup(id)

	connection, _ := fixture.dial(t, ticket)
	if connection == nil {
		t.Fatal("the stream refused a fresh ticket")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	readReplayNotice(t, connection, ctx)
	acknowledge := func(parsed int) {
		t.Helper()
		if err := connection.Write(ctx, websocket.MessageText, fmt.Appendf(nil, `{"ack":%d}`, parsed)); err != nil {
			t.Fatal(err)
		}
	}
	acknowledge(0)

	// 受け取ってから次を書くので、ここまでは何も飛ばない。
	piece := strings.Repeat("a", terminal.MinScrollback)
	for received := 0; received < unacknowledgedOutputLimit; received += len(piece) {
		process.feed(piece)
		if got := readBinary(t, connection, ctx, len(piece)); string(got) != piece {
			t.Fatalf("frame after %d bytes differs from what was written", received)
		}
	}

	// 窓が埋まっているので、これは送られずに再生バッファから押し出される。
	kibibyte := strings.Repeat("z", 1<<10)
	for written := 0; written <= terminal.MinScrollback; written += len(kibibyte) {
		process.feed(kibibyte)
		testwait.Until(t, func() bool { return strings.HasSuffix(string(snapshotOf(session)), kibibyte) })
	}
	process.feed("tail")
	testwait.Until(t, func() bool { return strings.HasSuffix(string(snapshotOf(session)), "tail") })
	retained := snapshotOf(session)
	acknowledge(unacknowledgedOutputLimit)

	kind, payload, err := connection.Read(ctx)
	if err != nil {
		t.Fatal(err)
	}
	var skipped struct {
		Skipped *struct {
			Start uint64 `json:"start"`
		} `json:"skipped"`
	}
	if kind != websocket.MessageText || json.Unmarshal(payload, &skipped) != nil || skipped.Skipped == nil {
		t.Fatalf("first frame after the acknowledgement = %v %.80q, want the skip notice", kind, payload)
	}
	if got := readBinary(t, connection, ctx, len(retained)); string(got) != string(retained) {
		t.Fatalf("after the skip received %d bytes ending %q, want the %d retained bytes", len(got), got[max(0, len(got)-8):], len(retained))
	}

	process.feed("still-live")
	if got := readBinary(t, connection, ctx, len("still-live")); string(got) != "still-live" {
		t.Fatalf("after the skip the link carried %q", got)
	}
}

// readBinary は、出力のフレームを合わせて size バイトになるまで読む。
func readBinary(t *testing.T, connection *websocket.Conn, ctx context.Context, size int) []byte {
	t.Helper()
	var received []byte
	for len(received) < size {
		kind, payload, err := connection.Read(ctx)
		if err != nil {
			t.Fatalf("read %d of %d bytes: %v", len(received), size, err)
		}
		if kind != websocket.MessageBinary {
			t.Fatalf("read %d of %d bytes, then a text frame %.80q", len(received), size, payload)
		}
		received = append(received, payload...)
	}
	return received
}

// ブラウザが「ターミナルを見せていない」と知らせると、mode 2033 を有効にした
// プログラムへ、見えていないことを知らせる。
func TestTheBrowserSayingItHidesTheTerminalReachesTheProgram(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	_, ticket := fixture.openShell(t)
	process := fixture.starter.last()
	connection, _ := fixture.dial(t, ticket)
	if connection == nil {
		t.Fatal("the stream refused a fresh ticket")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	readReplayNotice(t, connection, ctx)

	process.feed("\x1b[?2033h")
	// A browser that has not said yet is taken to show the terminal.
	testwait.Until(t, func() bool { return process.keystrokes() == "\x1b[?999;1n" })
	if err := connection.Write(ctx, websocket.MessageText, []byte(`{"visible":false}`)); err != nil {
		t.Fatal(err)
	}
	testwait.Until(t, func() bool { return process.keystrokes() == "\x1b[?999;1n\x1b[?999;2n" })
}

// newTicket は、すでに開いているセッションへ接続し直すためのチケットを取る。
func (f *terminalFixture) newTicket(t *testing.T, id string, cursors ...uint64) string {
	t.Helper()
	path := "/api/v1/terminal/sessions/" + id + "/stream"
	if len(cursors) != 0 {
		path += fmt.Sprintf("?cursor=%d", cursors[0])
	}
	response, body := f.do(t, http.MethodPost, path, "{}")
	if response.StatusCode != http.StatusCreated {
		t.Fatalf("issue a ticket = %d: %s", response.StatusCode, body)
	}
	var issued api.TerminalStreamTicket
	if err := json.Unmarshal([]byte(body), &issued); err != nil {
		t.Fatal(err)
	}
	return issued.StreamTicket
}

type replayNotice struct {
	Start     uint64 `json:"start"`
	Next      uint64 `json:"next"`
	End       uint64 `json:"end"`
	Truncated bool   `json:"truncated"`
}

func readReplayNotice(t *testing.T, connection *websocket.Conn, ctx context.Context) replayNotice {
	t.Helper()
	kind, payload, err := connection.Read(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if kind != websocket.MessageText {
		t.Fatalf("replay notice kind = %v, want text", kind)
	}
	var message struct {
		Replay replayNotice `json:"replay"`
	}
	if err := json.Unmarshal(payload, &message); err != nil {
		t.Fatal(err)
	}
	return message.Replay
}

// 改名は表示だけを変え、応答は一覧を返す。名前が要るのは、同じ相手へ
// 複数本開いたときに行が見分けられなくなるからである。
func TestRenamingASessionChangesTheListedTitle(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	id, _ := fixture.openShell(t)

	path := "/api/v1/terminal/sessions/" + id + "/title"
	response, body := fixture.do(t, http.MethodPut, path, `{"title":"  ログ監視  "}`)
	if response.StatusCode != http.StatusOK {
		t.Fatalf("rename = %d: %s", response.StatusCode, body)
	}
	var listed api.TerminalSessionList
	if err := json.Unmarshal([]byte(body), &listed); err != nil {
		t.Fatal(err)
	}
	if len(listed.Sessions) != 1 || listed.Sessions[0].Title != "ログ監視" {
		t.Fatalf("the rename response did not carry the trimmed title: %s", body)
	}

	// 拒否された名前は、以前の名前を残す。制御文字はそのまま画面へ出る
	// ので、名前としては受け取らない。
	refusals := []string{`{"title":""}`, `{"title":"esc\u001b[2J"}`, `{"nope":1}`}
	for _, refused := range refusals {
		response, body := fixture.do(t, http.MethodPut, path, refused)
		if response.StatusCode != http.StatusBadRequest {
			t.Errorf("rename %s = %d, want 400: %s", refused, response.StatusCode, body)
		}
	}
	_, body = fixture.do(t, http.MethodGet, "/api/v1/terminal/sessions", "")
	if !strings.Contains(body, "ログ監視") {
		t.Errorf("a refused rename replaced the name: %s", body)
	}

	response, _ = fixture.do(t, http.MethodPut, "/api/v1/terminal/sessions/absent/title", `{"title":"x"}`)
	if response.StatusCode != http.StatusNotFound {
		t.Errorf("rename of an unknown session = %d, want 404", response.StatusCode)
	}
}

func TestTerminalOSCTitleAndNotificationReachTheSessionList(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	response, body := fixture.do(t, http.MethodPost, "/api/v1/terminal/sessions", `{"kind":"ssh","alias":"orchid"}`)
	if response.StatusCode != http.StatusCreated {
		t.Fatalf("open = %d: %s", response.StatusCode, body)
	}
	var opened api.OpenTerminalSessionResponse
	if err := json.Unmarshal([]byte(body), &opened); err != nil {
		t.Fatal(err)
	}
	// The sequence is split across two reads to exercise chunk boundaries,
	// and everything stays in the scrollback because the browser terminal
	// applies the same title itself.
	fixture.ssh[0].feed("before\x1b]0;API認証")
	fixture.ssh[0].feed("の修正\x1b\\\x1b]777;notify;Claude Code;入力待ちです\aafter")

	var listed api.TerminalSessionList
	testwait.Until(t, func() bool {
		_, current := fixture.do(t, http.MethodGet, "/api/v1/terminal/sessions", "")
		if json.Unmarshal([]byte(current), &listed) != nil || len(listed.Sessions) != 1 {
			return false
		}
		return listed.Sessions[0].LastNotification != nil
	})
	session := listed.Sessions[0]
	if session.Title != "API認証の修正" || session.Presentation == nil || session.Presentation.TitleSource != api.Terminal {
		t.Fatalf("presentation=%+v title=%q", session.Presentation, session.Title)
	}
	if session.NotificationVersion == nil || *session.NotificationVersion != 1 || session.LastNotification.Title != "Claude Code" || session.LastNotification.Body != "入力待ちです" {
		t.Fatalf("notification=%d %+v", session.NotificationVersion, session.LastNotification)
	}
	core, ok := fixture.registry.Lookup(opened.Session.Id)
	if !ok {
		t.Fatal("opened session disappeared")
	}
	if snapshot := string(snapshotOf(core)); snapshot != "before\x1b]0;API認証の修正\x1b\\\x1b]777;notify;Claude Code;入力待ちです\aafter" {
		t.Fatalf("scrollback was altered: %q", snapshot)
	}
}

// The engine times the command, so a session shown in no browser is notified
// too. The browser words the notification from the seconds and the exit code.
func TestTheEndOfALongCommandReachesTheSessionListWithItsExitCode(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	started := time.Date(2026, 10, 28, 12, 0, 0, 0, time.UTC)
	var elapsed atomic.Int64
	fixture.registry.Now = func() time.Time { return started.Add(time.Duration(elapsed.Load())) }
	id, _ := fixture.openShell(t)
	process := fixture.starter.last()
	session, _ := fixture.registry.Lookup(id)

	process.feed("make\r\n\x1b]133;C\a")
	testwait.Until(t, func() bool { return strings.Contains(string(snapshotOf(session)), "133;C") })
	elapsed.Store(int64(terminal.LongCommand + time.Second))
	process.feed("\x1b]133;D;2\a")

	var listed api.TerminalSessionList
	testwait.Until(t, func() bool {
		_, current := fixture.do(t, http.MethodGet, "/api/v1/terminal/sessions", "")
		return json.Unmarshal([]byte(current), &listed) == nil && len(listed.Sessions) == 1 &&
			listed.Sessions[0].LastNotification != nil
	})
	notification := listed.Sessions[0].LastNotification
	finished := notification.FinishedCommand
	if finished == nil || finished.Seconds != 31 || finished.ExitCode == nil || *finished.ExitCode != 2 ||
		notification.Title != "" || notification.Body != "" {
		t.Fatalf("notification = %+v, finished command %+v", notification, finished)
	}
}

func TestTitleEndpointPinsAndUnpins(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	id, _ := fixture.openShell(t)
	path := "/api/v1/terminal/sessions/" + id + "/title"
	response, body := fixture.do(t, http.MethodPut, path, `{"title":"固定名"}`)
	if response.StatusCode != http.StatusOK || !strings.Contains(body, `"titlePinned":true`) {
		t.Fatalf("pin = %d: %s", response.StatusCode, body)
	}
	response, body = fixture.do(t, http.MethodPut, path, `{"title":null}`)
	if response.StatusCode != http.StatusOK || strings.Contains(body, `"titlePinned":true`) || !strings.Contains(body, `"title":"zsh"`) {
		t.Fatalf("unpin = %d: %s", response.StatusCode, body)
	}
	for _, invalid := range []string{`{}`, `{"title":false}`, `{"title":""}`, `{"unexpected":null}`} {
		response, _ = fixture.do(t, http.MethodPut, path, invalid)
		if response.StatusCode != http.StatusBadRequest {
			t.Fatalf("invalid %s = %d", invalid, response.StatusCode)
		}
	}
}

func TestOpeningASessionRefusesSizesThatOverflowTheTerminal(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	// 65616 truncated to uint16 is 80, so a cast-then-check would accept it.
	for name, body := range map[string]string{
		"overflowing cols": `{"kind":"shell","cols":65616,"rows":24}`,
		"past the maximum": `{"kind":"shell","cols":1001,"rows":24}`,
		"negative rows":    `{"kind":"shell","cols":80,"rows":-1}`,
	} {
		t.Run(name, func(t *testing.T) {
			response, contents := fixture.do(t, http.MethodPost, "/api/v1/terminal/sessions", body)
			if response.StatusCode != http.StatusBadRequest || !strings.Contains(contents, "invalid_terminal_size") {
				t.Fatalf("status = %d: %s", response.StatusCode, contents)
			}
		})
	}
	if opened := fixture.starter.opened(); len(opened) != 0 {
		t.Fatalf("a refused size still opened %#v", opened)
	}
}

// snapshotOf は、いまスクロールバックに残っている出力を先頭からの AttachFrom で読む。
func snapshotOf(session *terminal.Session) []byte {
	replay, stream, ok := session.AttachFrom(0)
	if !ok {
		return nil
	}
	session.Detach(stream)
	return replay.Data
}

func TestLockingTheVaultCutsAnOpenStreamAndLeavesTheSessionRunning(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	id, ticket := fixture.openShell(t)
	process := fixture.starter.last()
	connection, _ := fixture.dial(t, ticket)
	if connection == nil {
		t.Fatal("the stream refused a fresh ticket")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	readReplayNotice(t, connection, ctx)

	fixture.vault.lock()

	if _, _, err := connection.Read(ctx); err == nil {
		t.Fatal("the stream went on after the vault was locked")
	} else if ctx.Err() != nil {
		t.Fatal("the stream stayed open after the vault was locked")
	}
	// 切るのは入出力だけで、プログラムは動き続ける。ロックのあいだの出力は、解除したあとの接続で届く。
	process.feed("printed while locked\r\n")
	fixture.vault.unlock()
	response, body := fixture.do(t, http.MethodPost, "/api/v1/terminal/sessions/"+id+"/stream", "")
	if response.StatusCode != http.StatusCreated {
		t.Fatalf("a ticket after the unlock = %d: %s", response.StatusCode, body)
	}
	var issued api.TerminalStreamTicket
	if err := json.Unmarshal([]byte(body), &issued); err != nil {
		t.Fatal(err)
	}
	again, _ := fixture.dial(t, issued.StreamTicket)
	if again == nil {
		t.Fatal("the stream refused the session after the unlock")
	}
	readReplayNotice(t, again, ctx)
	if _, payload, err := again.Read(ctx); err != nil || string(payload) != "printed while locked\r\n" {
		t.Fatalf("output from the locked time = %q, %v", payload, err)
	}
}

func TestTheStreamRefusesATicketIssuedBeforeTheVaultWasLocked(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	_, ticket := fixture.openShell(t)

	fixture.vault.lock()

	connection, response := fixture.dial(t, ticket)
	if connection != nil {
		t.Fatal("a ticket from before the lock opened the stream")
	}
	if response == nil || response.StatusCode != http.StatusConflict {
		t.Fatalf("the refusal = %#v, want 409", response)
	}
}

func TestRevokingTheSessionThatAskedForTheTicketCutsItsOpenStream(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	id, ticket := fixture.openShell(t)
	connection, _ := fixture.dial(t, ticket)
	if connection == nil {
		t.Fatal("the stream refused a fresh ticket")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	readReplayNotice(t, connection, ctx)

	fixture.sessions.Revoke(fixture.signedIn.SessionID)

	if _, _, err := connection.Read(ctx); err == nil {
		t.Fatal("the stream went on after its session was revoked")
	} else if ctx.Err() != nil {
		t.Fatal("the stream stayed open after its session was revoked")
	}
	// 切るのは入出力だけで、ターミナルのセッションは残る。
	if _, running := fixture.registry.Lookup(id); !running {
		t.Fatal("revoking the browser's session closed the terminal session")
	}
}

func TestTheStreamRefusesATicketWhoseSessionWasRevoked(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	_, ticket := fixture.openShell(t)

	fixture.sessions.Revoke(fixture.signedIn.SessionID)

	connection, response := fixture.dial(t, ticket)
	if connection != nil {
		t.Fatal("a ticket of a revoked session opened the stream")
	}
	if response == nil || response.StatusCode != http.StatusForbidden {
		t.Fatalf("the refusal = %#v, want 403", response)
	}
}

// ほかのブラウザのセッションを失効させても、このブラウザの入出力は続く。
func TestRevokingAnotherSessionLeavesTheStreamOpen(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	_, ticket := fixture.openShell(t)
	process := fixture.starter.last()
	connection, _ := fixture.dial(t, ticket)
	if connection == nil {
		t.Fatal("the stream refused a fresh ticket")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	readReplayNotice(t, connection, ctx)
	other, _, err := fixture.sessions.JoinOrIssue("", "")
	if err != nil {
		t.Fatal(err)
	}

	fixture.sessions.Revoke(other.SessionID)

	process.feed("still attached\r\n")
	if _, payload, err := connection.Read(ctx); err != nil || string(payload) != "still attached\r\n" {
		t.Fatalf("output after another session was revoked = %q, %v", payload, err)
	}
}
