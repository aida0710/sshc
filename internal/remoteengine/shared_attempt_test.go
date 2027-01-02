package remoteengine

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"sshc/internal/testwait"
)

func TestCallersArrivingDuringAnAttemptShareItsResult(t *testing.T) {
	var attempts sharedAttempt[int]
	var started atomic.Int32
	release := make(chan struct{})
	failure := errors.New("the host did not answer")
	start := func(context.Context) (int, error) {
		started.Add(1)
		<-release
		return 0, failure
	}
	var waiting sync.WaitGroup
	results := make(chan error, 3)
	for range 3 {
		waiting.Add(1)
		go func() {
			defer waiting.Done()
			_, err := attempts.do(context.Background(), time.Minute, start)
			results <- err
		}()
	}
	testwait.Until(t, func() bool { return started.Load() != 0 })
	// 試みは release を閉じるまで終わらないので、この間に do に入った呼び出しは同じ試みに加わる。
	// sleep-allowed: ほかの呼び出しが do に入ったことを外から知る手段が無い。
	time.Sleep(100 * time.Millisecond)
	close(release)
	waiting.Wait()
	close(results)
	for err := range results {
		if !errors.Is(err, failure) {
			t.Fatalf("a caller got %v, want the shared failure", err)
		}
	}
	if started.Load() != 1 {
		t.Fatalf("started %d attempts for callers that arrived together, want 1", started.Load())
	}
}

func TestACallerThatGivesUpDoesNotCancelTheAttemptOthersWaitFor(t *testing.T) {
	var attempts sharedAttempt[string]
	var started atomic.Int32
	release := make(chan struct{})
	start := func(ctx context.Context) (string, error) {
		started.Add(1)
		select {
		case <-release:
			return "link", nil
		case <-ctx.Done():
			return "", ctx.Err()
		}
	}
	impatient, giveUp := context.WithCancel(context.Background())
	gaveUp := make(chan error, 1)
	go func() {
		_, err := attempts.do(impatient, time.Minute, start)
		gaveUp <- err
	}()
	// 試みを始めるのは、先に来た諦める側の呼び出しにする。
	testwait.Until(t, func() bool { return started.Load() == 1 })
	patient := make(chan string, 1)
	go func() {
		value, _ := attempts.do(context.Background(), time.Minute, start)
		patient <- value
	}()
	giveUp()
	if err := <-gaveUp; !errors.Is(err, context.Canceled) {
		t.Fatalf("the caller that gave up got %v", err)
	}
	attempts.mutex.Lock()
	running := attempts.running != nil
	attempts.mutex.Unlock()
	if !running {
		t.Fatal("the attempt ended when the caller that started it gave up")
	}
	// 試みは release を閉じるまで終わらないので、後の呼び出しはこの間に do に入って同じ試みに
	// 加わり、試みが終わったあとに自分の試みを始めることはない。
	// sleep-allowed: 後の呼び出しが do に入ったことを外から知る手段が無い。
	time.Sleep(100 * time.Millisecond)
	close(release)
	if value := <-patient; value != "link" {
		t.Fatalf("the remaining caller got %q, want the attempt's result", value)
	}
	if started.Load() != 1 {
		t.Fatalf("started %d attempts, want the one the impatient caller began to carry on", started.Load())
	}
}

func TestALinkFinishedAfterCloseIsClosedRatherThanKept(t *testing.T) {
	release := make(chan struct{})
	link := newFakeLink("", 0)
	connecting := make(chan struct{})
	host := newHostLink(func(context.Context) (Link, error) {
		close(connecting)
		<-release
		return link, nil
	}, linkLimits{attempt: time.Minute})
	result := make(chan error, 1)
	go func() {
		_, err := host.live(context.Background())
		result <- err
	}()
	<-connecting
	host.close()
	close(release)
	if err := <-result; !errors.Is(err, ErrClosed) {
		t.Fatalf("live after close = %v, want ErrClosed", err)
	}
	select {
	case <-link.done:
	default:
		t.Fatal("the link that finished after close was left open")
	}
}

func TestASilentSSHConnectionIsGivenUpOnAndTheEngineReachedAgainOverANewOne(t *testing.T) {
	remote := newFakeRemoteEngine(t)
	var connections atomic.Int32
	var current *fakeLink
	manager := NewManager(ManagerOptions{
		Store:        newStore(t),
		LocalVersion: "v9",
		Connect: func(context.Context, string) (Link, error) {
			connections.Add(1)
			current = newFakeLink(remote.server.URL+"/#x", 0)
			return &handoffLink{fakeLink: current, handoff: remote.handoffDocument("v9")}, nil
		},
	})
	t.Cleanup(manager.Close)
	manager.answerLimit = 100 * time.Millisecond
	if _, err := manager.AddEngine(context.Background(), "r100"); err != nil {
		t.Fatal(err)
	}
	remote.stalled.Store(true)
	current.silent.Store(true)
	started := time.Now()
	status, body, _ := forward(t, manager, http.MethodGet, "")
	if status != http.StatusBadGateway || !strings.Contains(body, "remote_engine_unreachable") {
		t.Fatalf("a request the remote never answers = %d %s", status, body)
	}
	if waited := time.Since(started); waited > 5*time.Second {
		t.Fatalf("waited %v for an answer that never came", waited)
	}
	remote.stalled.Store(false)
	if status, body, _ := forward(t, manager, http.MethodGet, ""); status != http.StatusOK {
		t.Fatalf("the next request = %d %s", status, body)
	}
	if connections.Load() != 2 {
		t.Fatalf("opened %d SSH connections, want a new one after the silent one was given up", connections.Load())
	}
}

func TestAnAttemptThatNeverEndsIsCancelledAtItsLimitAndTheNextCallerStartsAnew(t *testing.T) {
	var attempts sharedAttempt[string]
	var started atomic.Int32
	start := func(ctx context.Context) (string, error) {
		started.Add(1)
		<-ctx.Done()
		return "", ctx.Err()
	}
	if _, err := attempts.do(context.Background(), 50*time.Millisecond, start); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("an attempt that never ends = %v, want its limit", err)
	}
	if _, err := attempts.do(context.Background(), 50*time.Millisecond, start); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("the next attempt = %v, want its limit", err)
	}
	if started.Load() != 2 {
		t.Fatalf("started %d attempts, want a new one after the first reached its limit", started.Load())
	}
}

func TestAConnectionThatNeverAuthenticatesEndsAtTheLinkLimit(t *testing.T) {
	manager := NewManager(ManagerOptions{
		Store: newStore(t), LocalVersion: "v9",
		Connect: func(ctx context.Context, _ string) (Link, error) {
			// sshclient stops its ConnectTimeout once authentication begins, so
			// only the attempt's own limit ends a server that never answers.
			<-ctx.Done()
			return nil, ctx.Err()
		},
	})
	t.Cleanup(manager.Close)
	manager.linkLimits.attempt = 100 * time.Millisecond
	if err := manager.options.Store.AddEngine(named("r100")); err != nil {
		t.Fatal(err)
	}
	for attempt := 1; attempt <= 2; attempt++ {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		_, err := manager.EngineStatus(ctx, "r100")
		callerExpired := ctx.Err() != nil
		cancel()
		if err == nil || callerExpired {
			t.Fatalf("status #%d = %v, want the connection attempt to end on its own", attempt, err)
		}
		// 制限は試みを始める前から数え、Waited は試みの中から数えるので、Waited は制限よりわずかに短くなることがある。
		var failure *ConnectError
		if !errors.As(err, &failure) || failure.Waited < manager.linkLimits.attempt/2 {
			t.Fatalf("status #%d = %v, want it to say how long the host was waited for", attempt, err)
		}
	}
}

func TestClosingTheManagerCancelsAConnectionAttemptInProgress(t *testing.T) {
	connecting := make(chan struct{})
	cancelled := make(chan struct{})
	manager := NewManager(ManagerOptions{
		Store: newStore(t), LocalVersion: "v9",
		Connect: func(ctx context.Context, _ string) (Link, error) {
			close(connecting)
			<-ctx.Done()
			close(cancelled)
			return nil, ctx.Err()
		},
	})
	if err := manager.options.Store.AddEngine(named("r100")); err != nil {
		t.Fatal(err)
	}
	go func() { _, _ = manager.EngineStatus(context.Background(), "r100") }()
	<-connecting
	manager.Close()
	select {
	case <-cancelled:
	case <-time.After(5 * time.Second):
		t.Fatal("the connection attempt kept running after the manager closed")
	}
}

func TestAnEngineThatNeverAnswersTheSessionRequestDoesNotHoldLaterRequests(t *testing.T) {
	remote := newFakeRemoteEngine(t)
	remote.sessionStalled.Store(true)
	manager := NewManager(ManagerOptions{
		Store: newStore(t), LocalVersion: "v9",
		Connect: func(context.Context, string) (Link, error) {
			return &handoffLink{fakeLink: newFakeLink(remote.server.URL+"/#x", 0), handoff: remote.handoffDocument("v9")}, nil
		},
	})
	t.Cleanup(manager.Close)
	manager.sessionLimit = 100 * time.Millisecond
	if err := manager.options.Store.AddEngine(named("r100")); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if _, err := manager.EngineStatus(ctx, "r100"); err == nil || ctx.Err() != nil {
		t.Fatalf("status from an engine that never answers /cli/session = %v, want the attach to end on its own", err)
	}
	remote.sessionStalled.Store(false)
	if _, err := manager.EngineStatus(ctx, "r100"); err != nil {
		t.Fatalf("status after the engine answers again = %v", err)
	}
}

func TestAStalledEngineOverAnAnsweringSSHConnectionKeepsTheConnection(t *testing.T) {
	remote := newFakeRemoteEngine(t)
	var connections atomic.Int32
	var current *fakeLink
	manager := NewManager(ManagerOptions{
		Store: newStore(t), LocalVersion: "v9",
		Connect: func(context.Context, string) (Link, error) {
			connections.Add(1)
			current = newFakeLink(remote.server.URL+"/#x", 0)
			return &handoffLink{fakeLink: current, handoff: remote.handoffDocument("v9")}, nil
		},
	})
	t.Cleanup(manager.Close)
	manager.answerLimit = 100 * time.Millisecond
	if _, err := manager.AddEngine(context.Background(), "r100"); err != nil {
		t.Fatal(err)
	}
	remote.stalled.Store(true)
	if status, body, _ := forward(t, manager, http.MethodGet, ""); status != http.StatusBadGateway {
		t.Fatalf("a request the remote never answers = %d %s", status, body)
	}
	// 同じ SSH の接続の上で、エンジンの更新の出力や別タブの中継が続いている。
	select {
	case <-current.done:
		t.Fatal("the SSH connection was closed although it still answers keepalives")
	default:
	}
	remote.stalled.Store(false)
	if status, body, _ := forward(t, manager, http.MethodGet, ""); status != http.StatusOK {
		t.Fatalf("the next request = %d %s", status, body)
	}
	if connections.Load() != 1 {
		t.Fatalf("opened %d SSH connections, want the answering one kept", connections.Load())
	}
}

// よそのマシンを待ってから答える操作は、短い上限では切らない。接続先がまだ働いているうちに「届かない」と
// 断ると、認証情報を捨て、受け取っていた確認のトークンも使えなくなる。
func TestAnOperationThatWaitsForAnotherHostIsGivenUpOnlyAtTheLongLimit(t *testing.T) {
	remote := newFakeRemoteEngine(t)
	var current *fakeLink
	manager := NewManager(ManagerOptions{
		Store: newStore(t), LocalVersion: "v9",
		Connect: func(context.Context, string) (Link, error) {
			current = newFakeLink(remote.server.URL+"/#x", 0)
			return &handoffLink{fakeLink: current, handoff: remote.handoffDocument("v9")}, nil
		},
	})
	t.Cleanup(manager.Close)
	manager.answerLimit = 50 * time.Millisecond
	manager.slowAnswerLimit = 400 * time.Millisecond
	if _, err := manager.AddEngine(context.Background(), "r100"); err != nil {
		t.Fatal(err)
	}
	remote.stalled.Store(true)
	current.silent.Store(true)
	request := httptest.NewRequest(http.MethodGet, "/api/v1/engines/r100/terminal/sessions", nil)
	recorder := httptest.NewRecorder()
	started := time.Now()
	if err := manager.ForwardSlowAPI(recorder, request, "r100", "/api/v1/terminal/sessions"); err != nil {
		t.Fatal(err)
	}
	if waited := time.Since(started); waited < 300*time.Millisecond {
		t.Fatalf("gave up after %v, at the short limit", waited)
	}
	if !strings.Contains(recorder.Body.String(), "remote_engine_unreachable") {
		t.Fatalf("an operation the remote never answers = %s", recorder.Body.String())
	}
}
