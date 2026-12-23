package terminal_test

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"sshc/internal/terminal"
	"sshc/internal/testwait"
)

// transportLost は、SSH の接続が落ちたときに sshclient が返す終わり方である。
var transportLost = terminal.ExitInfo{Code: terminal.ExitCodeUnknown, TransportLost: true}

type readyProcess struct {
	*fakeProcess
	ready    chan struct{}
	readyErr error
	prompt   atomic.Bool

	announcedMutex sync.Mutex
	announced      []string
}

func newReadyProcess() *readyProcess {
	return &readyProcess{fakeProcess: newFakeProcess(), ready: make(chan struct{})}
}

func (p *readyProcess) Ready() <-chan struct{} { return p.ready }
func (p *readyProcess) ReadyErr() error        { return p.readyErr }
func (p *readyProcess) AwaitingPrompt() bool   { return p.prompt.Load() }

// Announce は、SSH のセッションが接続ログの行をターミナルへ書くのと同じ口である。
func (p *readyProcess) Announce(message string) {
	p.announcedMutex.Lock()
	defer p.announcedMutex.Unlock()
	p.announced = append(p.announced, message)
}

func (p *readyProcess) announcements() []string {
	p.announcedMutex.Lock()
	defer p.announcedMutex.Unlock()
	return slices.Clone(p.announced)
}

func (p *readyProcess) finishOpen(err error) {
	p.readyErr = err
	close(p.ready)
}

type readyOpenSpy struct {
	mutex     sync.Mutex
	processes []*readyProcess
}

func (s *readyOpenSpy) open(_ context.Context, _ terminal.Size) (terminal.Process, error) {
	process := newReadyProcess()
	s.mutex.Lock()
	s.processes = append(s.processes, process)
	s.mutex.Unlock()
	return process, nil
}

func (s *readyOpenSpy) at(index int) *readyProcess {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	if index >= len(s.processes) {
		return nil
	}
	return s.processes[index]
}

func (s *readyOpenSpy) count() int {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	return len(s.processes)
}

type openSpy struct {
	mutex     sync.Mutex
	processes []*fakeProcess
	sizes     []terminal.Size
	// automatic は、それぞれの呼び出しが自動再接続の試みだったかである。
	automatic []bool
	calls     int
	failUpTo  int
}

func (s *openSpy) open(ctx context.Context, size terminal.Size) (terminal.Process, error) {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	s.sizes = append(s.sizes, size)
	s.automatic = append(s.automatic, terminal.IsAutomaticReconnect(ctx))
	s.calls++
	if s.calls > 1 && s.calls <= s.failUpTo {
		return nil, context.DeadlineExceeded
	}
	process := newFakeProcess()
	s.processes = append(s.processes, process)
	return process, nil
}

func (s *openSpy) at(index int) *fakeProcess {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	if index >= len(s.processes) {
		return nil
	}
	return s.processes[index]
}

func (s *openSpy) count() int {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	return s.calls
}

func (s *openSpy) automaticAt(index int) bool {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	return index < len(s.automatic) && s.automatic[index]
}

func (s *openSpy) sizeAt(index int) terminal.Size {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	if index >= len(s.sizes) {
		return terminal.Size{}
	}
	return s.sizes[index]
}

func TestAReconnectedShellStartsAtTheLatestTerminalSize(t *testing.T) {
	spy := &openSpy{}
	registry, _ := newFastRegistry()
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "gateway", Title: "gateway", Open: spy.open,
		Size: terminal.Size{Cols: 80, Rows: 24},
	})
	if err != nil {
		t.Fatal(err)
	}
	// セッションを開いたあとに、ブラウザのウィンドウが大きくなった。
	if err := session.Resize(terminal.Size{Cols: 200, Rows: 50}); err != nil {
		t.Fatal(err)
	}

	spy.at(0).exit(transportLost)
	testwait.Until(t, func() bool { return spy.count() >= 2 })
	if got := spy.sizeAt(1); got != (terminal.Size{Cols: 200, Rows: 50}) {
		t.Fatalf("automatic reconnect opened with %+v, want the latest 200x50", got)
	}
	spy.at(1).exit(transportLost)
	testwait.Until(t, func() bool { return spy.count() >= 3 })
	if got := spy.sizeAt(2); got != (terminal.Size{Cols: 200, Rows: 50}) {
		t.Fatalf("second automatic reconnect opened with %+v, want 200x50", got)
	}

	// ふつうに終わったあとの手動の再接続も、その大きさを使わなければならない。
	spy.at(2).exit(terminal.ExitInfo{Code: 0})
	testwait.Until(t, func() bool { return !session.Live() })
	if _, err := registry.Reconnect(context.Background(), session.ID()); err != nil {
		t.Fatal(err)
	}
	testwait.Until(t, func() bool { return spy.count() >= 4 })
	if got := spy.sizeAt(3); got != (terminal.Size{Cols: 200, Rows: 50}) {
		t.Fatalf("manual reconnect opened with %+v, want the latest 200x50", got)
	}
}

func TestAResizeWhileWaitingToReconnectShapesTheNextShell(t *testing.T) {
	spy := &openSpy{}
	registry, _ := newRegistry(terminal.DefaultLimits())
	// 待ちが長いと、セッションは PTY の無いまま、再接続中の状態にとどまる。
	registry.ReconnectDelay = func(int) time.Duration { return 300 * time.Millisecond }
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "gateway", Title: "gateway", Open: spy.open,
		Size: terminal.Size{Cols: 80, Rows: 24},
	})
	if err != nil {
		t.Fatal(err)
	}
	spy.at(0).exit(transportLost)
	testwait.Until(t, func() bool { return session.View().State == terminal.StateReconnecting })

	// 大きさを変えるものがまだ無いあいだに、ブラウザのウィンドウが大きくなる。この求めを失ってはならない。
	// ブラウザは送り直さない。
	if err := session.Resize(terminal.Size{Cols: 200, Rows: 50}); err != nil {
		t.Fatalf("resize while reconnecting = %v", err)
	}
	testwait.Until(t, func() bool { return spy.count() >= 2 })
	if got := spy.sizeAt(1); got != (terminal.Size{Cols: 200, Rows: 50}) {
		t.Fatalf("reconnect after a resize while waiting opened with %+v, want 200x50", got)
	}
	if err := registry.Close(session.ID()); err != nil {
		t.Fatal(err)
	}
	testwait.Until(t, func() bool { return !session.Live() })
}

func TestALostTransportIsDialledAgain(t *testing.T) {
	spy := &openSpy{}
	registry, _ := newFastRegistry()
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "gateway", Title: "gateway", Open: spy.open,
	})
	if err != nil {
		t.Fatal(err)
	}

	spy.at(0).exit(transportLost)

	testwait.Until(t, func() bool { return spy.count() >= 2 }) // 接続し直しに行かなかった
	if !session.Live() {
		t.Error("繋ぎ直しているあいだに、終了済みにされた")
	}

	testwait.Until(t, func() bool {
		return strings.Contains(string(snapshotOf(session)), "再接続しました")
	})
	if !strings.Contains(string(snapshotOf(session)), "新しいシェル") {
		t.Error("新しいシェルであることを言っていない: 前の続きだと思わせてはならない")
	}
}

func TestAShellThatExitedIsLeftAlone(t *testing.T) {
	spy := &openSpy{}
	registry, _ := newFastRegistry()
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "gateway", Title: "gateway", Open: spy.open,
	})
	if err != nil {
		t.Fatal(err)
	}

	spy.at(0).exit(terminal.ExitInfo{Code: 0})

	testwait.Until(t, func() bool { return !session.Live() }) // 終わらなかった
	if spy.count() != 1 {
		t.Errorf("繋ぎ直しに行った: 呼ばれた回数 %d", spy.count())
	}
}

func TestGivingUpIsSaidOutLoud(t *testing.T) {
	spy := &openSpy{failUpTo: 1 + terminal.MaxReconnects}
	registry, _ := newFastRegistry()
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "gateway", Title: "gateway", Open: spy.open,
	})
	if err != nil {
		t.Fatal(err)
	}
	spy.at(0).exit(transportLost)

	testwait.Until(t, func() bool { return !session.Live() }) // 諦めなかった
	if !strings.Contains(string(snapshotOf(session)), "再接続できる回数の上限に達しました") {
		t.Error("諦めたことを言っていない")
	}
	view := session.View()
	if view.State != terminal.StateExited || view.Problem != "reconnect_exhausted" {
		t.Errorf("state/problem = %q/%q, want exited/reconnect_exhausted", view.State, view.Problem)
	}
}

func TestAsynchronousHandshakeFailuresConsumeTheReconnectBudget(t *testing.T) {
	spy := &readyOpenSpy{}
	registry, _ := newFastRegistry()
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "gateway", Title: "gateway", Open: spy.open,
	})
	if err != nil {
		t.Fatal(err)
	}

	if state := session.View().State; state != terminal.StateConnecting {
		t.Fatalf("initial state = %q, want connecting", state)
	}
	connected := make(chan struct{}, 1)
	session.WhenConnected(func() { connected <- struct{}{} })
	select {
	case <-connected:
		t.Fatal("connected callback ran before the asynchronous handshake")
	default:
	}
	spy.at(0).finishOpen(nil)
	testwait.Until(t, func() bool { return session.View().State == terminal.StateConnected })
	select {
	case <-connected:
	case <-time.After(time.Second):
		t.Fatal("connected callback did not run after Ready succeeded")
	}
	spy.at(0).exit(transportLost)

	for attempt := 1; attempt <= terminal.MaxReconnects; attempt++ {
		testwait.Until(t, func() bool { return spy.count() > attempt })
		candidate := spy.at(attempt)
		candidate.finishOpen(context.DeadlineExceeded)
		candidate.exit(terminal.ExitInfo{Code: 255})
	}

	testwait.Until(t, func() bool { return !session.Live() })
	if calls := spy.count(); calls != 1+terminal.MaxReconnects {
		t.Fatalf("open calls = %d, want initial + %d reconnects", calls, terminal.MaxReconnects)
	}
	view := session.View()
	if view.State != terminal.StateExited || view.Problem != "reconnect_exhausted" {
		t.Fatalf("state/problem = %q/%q, want exited/reconnect_exhausted", view.State, view.Problem)
	}
}

func TestAsynchronousHandshakeErrorKeepsItsTypedClassification(t *testing.T) {
	classified := errors.New("classified handshake failure")
	spy := &readyOpenSpy{}
	registry, _ := newFastRegistry()
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "gateway", Title: "gateway", Open: spy.open,
		ReconnectError: func(err error) (bool, string) {
			if errors.Is(err, classified) {
				return false, "host_key_changed"
			}
			return true, "reconnect_failed"
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	spy.at(0).finishOpen(nil)
	testwait.Until(t, func() bool { return session.View().State == terminal.StateConnected })
	spy.at(0).exit(transportLost)
	testwait.Until(t, func() bool { return spy.count() == 2 })
	spy.at(1).finishOpen(fmt.Errorf("wrapped: %w", classified))
	spy.at(1).exit(terminal.ExitInfo{Code: 255})

	testwait.Until(t, func() bool { return !session.Live() })
	if calls := spy.count(); calls != 2 {
		t.Fatalf("open calls = %d, want classification to stop after one reconnect", calls)
	}
	if problem := session.View().Problem; problem != "host_key_changed" {
		t.Fatalf("problem = %q, want host_key_changed", problem)
	}
}

func TestReconnectStateIsVisibleWhileWaiting(t *testing.T) {
	spy := &openSpy{}
	registry, _ := newRegistry(terminal.DefaultLimits())
	registry.ReconnectDelay = func(int) time.Duration { return time.Hour }
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "gateway", Title: "gateway", Open: spy.open,
	})
	if err != nil {
		t.Fatal(err)
	}
	spy.at(0).exit(transportLost)

	testwait.Until(t, func() bool { return session.View().State == terminal.StateReconnecting })
	view := session.View()
	if view.Reconnect == nil || view.Reconnect.Attempt != 1 || view.Reconnect.Limit != terminal.MaxReconnects {
		t.Fatalf("reconnect = %#v", view.Reconnect)
	}
	if view.Reconnect.RetryAt.IsZero() {
		t.Error("次回試行時刻が無い")
	}
	if err := registry.Close(session.ID()); err != nil {
		t.Fatal(err)
	}
	testwait.Until(t, func() bool { return !session.Live() })
}

func TestStoppingTheReconnectWaitLeavesAnExitedPaneToReconnectByHand(t *testing.T) {
	spy := &openSpy{}
	registry, _ := newRegistry(terminal.DefaultLimits())
	registry.ReconnectDelay = func(int) time.Duration { return time.Hour }
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "gateway", Title: "gateway", Open: spy.open,
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := registry.StopReconnecting(context.Background(), session.ID()); !errors.Is(err, terminal.ErrNotReconnecting) {
		t.Fatalf("stopping a live session = %v, want ErrNotReconnecting", err)
	}
	spy.at(0).exit(transportLost)
	testwait.Until(t, func() bool { return session.View().State == terminal.StateReconnecting })

	if err := registry.StopReconnecting(context.Background(), session.ID()); err != nil {
		t.Fatal(err)
	}
	testwait.Until(t, func() bool { return session.View().State == terminal.StateExited })
	view := session.View()
	if view.Problem != "reconnect_stopped" || view.Reconnect != nil || view.Exited == nil {
		t.Fatalf("view after stop = state=%s problem=%q reconnect=%v exited=%v", view.State, view.Problem, view.Reconnect, view.Exited)
	}
	if !strings.Contains(string(snapshotOf(session)), "再接続を停止しました") {
		t.Fatalf("stop was not announced: %q", snapshotOf(session))
	}
	if spy.count() != 1 {
		t.Fatalf("stop still dialled again: %d opens", spy.count())
	}
	if err := registry.StopReconnecting(context.Background(), session.ID()); !errors.Is(err, terminal.ErrNotReconnecting) {
		t.Fatalf("second stop = %v, want ErrNotReconnecting", err)
	}

	// ペインは残っていて、あとから手で再接続できる。
	if _, err := registry.Reconnect(context.Background(), session.ID()); err != nil {
		t.Fatalf("manual reconnect after stop: %v", err)
	}
	testwait.Until(t, func() bool { return session.View().State == terminal.StateConnected && spy.count() == 2 })
	if err := registry.Close(session.ID()); err != nil {
		t.Fatal(err)
	}
	testwait.Until(t, func() bool { return !session.Live() })
}

func TestReconnectStopsWhenTheFailureNeedsUserAction(t *testing.T) {
	spy := &openSpy{failUpTo: 1 + terminal.MaxReconnects}
	registry, _ := newFastRegistry()
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "gateway", Title: "gateway", Open: spy.open,
		ReconnectError: func(error) (bool, string) { return false, "host_key_changed" },
	})
	if err != nil {
		t.Fatal(err)
	}
	spy.at(0).exit(transportLost)

	testwait.Until(t, func() bool { return !session.Live() })
	if spy.count() != 2 {
		t.Fatalf("open calls = %d, want initial + one reconnect", spy.count())
	}
	view := session.View()
	if view.Problem != "host_key_changed" || view.State != terminal.StateExited {
		t.Fatalf("state/problem = %q/%q", view.State, view.Problem)
	}
}

func TestALocalShellIsNeverDialledAgain(t *testing.T) {
	registry, starter := newFastRegistry()
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindShell, Title: "zsh", Command: terminal.Command{Path: "/bin/sh"},
	})
	if err != nil {
		t.Fatal(err)
	}
	before := len(starter.processes)

	starter.processes[len(starter.processes)-1].exit(transportLost)

	testwait.Until(t, func() bool { return !session.Live() }) // 終わらなかった
	if len(starter.processes) != before {
		t.Error("ローカルのシェルを繋ぎ直しに行った")
	}
}

func newFastRegistry() (*terminal.Registry, *fakeStarter) {
	registry, starter := newRegistry(terminal.DefaultLimits())
	registry.ReconnectDelay = func(int) time.Duration { return 0 }
	registry.NetworkRetryInterval = time.Millisecond
	return registry, starter
}

func TestAnAttachedStreamLearnsThatAReconnectReplacedTheShell(t *testing.T) {
	spy := &openSpy{}
	registry, _ := newFastRegistry()
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "gateway", Title: "gateway", Open: spy.open,
	})
	if err != nil {
		t.Fatal(err)
	}
	_, stream, ok := session.AttachFrom(0)
	if !ok {
		t.Fatal("could not attach")
	}
	defer session.Detach(stream)
	select {
	case <-stream.ShellReplaced():
		t.Fatal("the shell the stream attached to was announced as a replacement")
	default:
	}

	spy.at(0).exit(transportLost)
	testwait.Until(t, func() bool { return spy.count() >= 2 })
	select {
	case <-stream.ShellReplaced():
	case <-time.After(5 * time.Second):
		t.Fatal("the stream was not told that a new shell replaced the old one")
	}
}

func TestKeystrokesDuringAReconnectAreDropped(t *testing.T) {
	spy := &openSpy{}
	registry, _ := newRegistry(terminal.DefaultLimits())
	registry.ReconnectDelay = func(int) time.Duration { return 150 * time.Millisecond }
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "gateway", Title: "gateway", Open: spy.open,
	})
	if err != nil {
		t.Fatal(err)
	}
	first := spy.at(0)
	first.exit(transportLost)

	testwait.Until(t, func() bool {
		return strings.Contains(string(snapshotOf(session)), "再接続します")
	})
	if _, err := session.Write([]byte("rm -rf /tmp/half")); err != nil {
		t.Fatalf("繋ぎ直しのあいだの打鍵が失敗した: %v", err)
	}

	testwait.Until(t, func() bool { return spy.count() >= 2 })
	testwait.Until(t, func() bool {
		return strings.Contains(string(snapshotOf(session)), "再接続しました")
	})

	if got := spy.at(1).keystrokes(); got != "" {
		t.Errorf("溜めた打鍵が新しいシェルへ届いた: %q", got)
	}
}

func TestKeystrokesDuringReconnectHandshakeAreDroppedUntilReady(t *testing.T) {
	spy := &readyOpenSpy{}
	registry, _ := newFastRegistry()
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "gateway", Title: "gateway", Open: spy.open,
	})
	if err != nil {
		t.Fatal(err)
	}
	first := spy.at(0)
	first.finishOpen(nil)
	testwait.Until(t, func() bool { return session.View().State == terminal.StateConnected })
	first.exit(transportLost)

	testwait.Until(t, func() bool { return spy.count() >= 2 })
	second := spy.at(1)
	testwait.Until(t, func() bool { return session.View().State == terminal.StateReconnecting })
	if _, err := session.Write([]byte("dangerous-command\r")); err != nil {
		t.Fatalf("Write during handshake = %v", err)
	}
	if got := second.keystrokes(); got != "" {
		t.Fatalf("Ready前の入力が新しいshellへ渡った: %q", got)
	}

	second.finishOpen(nil)
	second.exit(terminal.ExitInfo{Code: 0})
}

func TestStartupCommandsAreSentOnceEveryConnectionBecomesReady(t *testing.T) {
	spy := &readyOpenSpy{}
	registry, _ := newFastRegistry()
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "gateway", Title: "gateway", Open: spy.open,
		Startup: func() terminal.Startup {
			return terminal.Startup{Steps: []terminal.StartupStep{{Send: "cd /srv/app", Enter: true}}}
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	first := spy.at(0)
	if got := first.keystrokes(); got != "" {
		t.Fatalf("startup was sent before Ready: %q", got)
	}
	first.finishOpen(nil)
	testwait.Until(t, func() bool { return first.keystrokes() == "cd /srv/app\r" })
	first.exit(transportLost)

	testwait.Until(t, func() bool { return spy.count() >= 2 })
	second := spy.at(1)
	if got := second.keystrokes(); got != "" {
		t.Fatalf("startup reached the reconnected shell before Ready: %q", got)
	}
	second.finishOpen(nil)
	testwait.Until(t, func() bool { return second.keystrokes() == "cd /srv/app\r" })
	if got := first.keystrokes(); got != "cd /srv/app\r" {
		t.Fatalf("the first shell received the startup again: %q", got)
	}
	second.exit(terminal.ExitInfo{Code: 0})
	testwait.Until(t, func() bool { return !session.Live() })
}

// 起動スニペットを送らなかったことの知らせも、コマンドと同じく Ready の後に世代ごとに
// 書く。認証の問いに紛れず、自動再接続した新しいシェルでもユーザーに届く。
func TestAStartupNoticeIsAnnouncedOnceEveryConnectionBecomesReady(t *testing.T) {
	const notice = "起動スニペットを送りませんでした。"
	spy := &readyOpenSpy{}
	registry, _ := newFastRegistry()
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "gateway", Title: "gateway", Open: spy.open,
		Startup: func() terminal.Startup { return terminal.Startup{Notice: notice} },
	})
	if err != nil {
		t.Fatal(err)
	}
	first := spy.at(0)
	if got := first.announcements(); len(got) != 0 {
		t.Fatalf("the notice was written before Ready: %q", got)
	}
	first.finishOpen(nil)
	testwait.Until(t, func() bool { return len(first.announcements()) == 1 })
	first.exit(transportLost)

	testwait.Until(t, func() bool { return spy.count() >= 2 })
	second := spy.at(1)
	if got := second.announcements(); len(got) != 0 {
		t.Fatalf("the notice reached the reconnected shell before Ready: %q", got)
	}
	second.finishOpen(nil)
	testwait.Until(t, func() bool { return len(second.announcements()) == 1 })
	if got := second.announcements(); got[0] != notice {
		t.Fatalf("announcements = %q", got)
	}
	if got := first.announcements(); len(got) != 1 {
		t.Fatalf("the first shell was told again: %q", got)
	}
	if got := second.keystrokes(); got != "" {
		t.Fatalf("a notice without commands typed %q", got)
	}
	second.exit(terminal.ExitInfo{Code: 0})
	testwait.Until(t, func() bool { return !session.Live() })
}

func TestAuthenticationPromptStillAcceptsInputBeforeReady(t *testing.T) {
	spy := &readyOpenSpy{}
	registry, _ := newFastRegistry()
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "gateway", Title: "gateway", Open: spy.open,
	})
	if err != nil {
		t.Fatal(err)
	}
	process := spy.at(0)
	if session.View().AwaitingPrompt {
		t.Fatal("the view says a prompt waits before one was shown")
	}
	process.prompt.Store(true)
	if !session.View().AwaitingPrompt {
		t.Fatal("the view does not say that the prompt waits for an answer")
	}
	if _, err := session.Write([]byte("answer\r")); err != nil {
		t.Fatalf("Write to prompt = %v", err)
	}
	if got := process.keystrokes(); got != "answer\r" {
		t.Fatalf("prompt answer = %q", got)
	}
	process.finishOpen(context.Canceled)
	process.exit(transportLost)
}

type closingSpy struct {
	mutex     sync.Mutex
	processes []*fakeProcess
}

type reclaimedProcess struct {
	*fakeProcess
	closed chan struct{}
	once   sync.Once
}

func newReclaimedProcess() *reclaimedProcess {
	return &reclaimedProcess{fakeProcess: newFakeProcess(), closed: make(chan struct{})}
}

func (p *reclaimedProcess) Close() error {
	p.once.Do(func() {
		p.fakeProcess.exit(terminal.ExitInfo{Code: -1})
		close(p.closed)
	})
	return nil
}

func (p *reclaimedProcess) ForceClose() error { return p.Close() }

type blockingReconnectSpy struct {
	initial     *fakeProcess
	entered     chan struct{}
	replacement chan *reclaimedProcess
	calls       atomic.Int32
}

func newBlockingReconnectSpy() *blockingReconnectSpy {
	return &blockingReconnectSpy{
		initial: newFakeProcess(), entered: make(chan struct{}),
		replacement: make(chan *reclaimedProcess, 1),
	}
}

func (s *blockingReconnectSpy) open(ctx context.Context, _ terminal.Size) (terminal.Process, error) {
	if s.calls.Add(1) == 1 {
		return s.initial, nil
	}
	close(s.entered)
	<-ctx.Done()
	process := newReclaimedProcess()
	s.replacement <- process
	return process, nil
}

func TestStoppingDuringReconnectOpenCancelsAndReclaimsTheReturnedProcess(t *testing.T) {
	for _, test := range []struct {
		name string
		stop func(*terminal.Registry, *terminal.Session) error
	}{
		{name: "close", stop: func(registry *terminal.Registry, session *terminal.Session) error {
			return registry.Close(session.ID())
		}},
		{name: "shutdown", stop: func(registry *terminal.Registry, _ *terminal.Session) error {
			registry.BeginShutdown()
			return registry.Wait()
		}},
	} {
		t.Run(test.name, func(t *testing.T) {
			spy := newBlockingReconnectSpy()
			registry, _ := newFastRegistry()
			session, err := registry.Open(context.Background(), terminal.Spec{
				Kind: terminal.KindSSH, Alias: "gateway", Title: "gateway", Open: spy.open,
			})
			if err != nil {
				t.Fatal(err)
			}
			spy.initial.exit(transportLost)
			select {
			case <-spy.entered:
			case <-time.After(time.Second):
				t.Fatal("reconnect Open was not entered")
			}

			stopped := make(chan error, 1)
			go func() { stopped <- test.stop(registry, session) }()
			var replacement *reclaimedProcess
			select {
			case replacement = <-spy.replacement:
			case <-time.After(time.Second):
				t.Fatal("reconnect context was not cancelled")
			}
			select {
			case <-replacement.closed:
			case <-time.After(time.Second):
				t.Fatal("Process returned after stop was not reclaimed")
			}
			select {
			case err := <-stopped:
				if err != nil {
					t.Fatal(err)
				}
			case <-time.After(time.Second):
				t.Fatal("stop did not join the reconnect lifecycle")
			}
			testwait.Until(t, func() bool { return !session.Live() })
			if state := session.View().State; state == terminal.StateConnected {
				t.Fatal("a Process returned after stop was published as connected")
			}
		})
	}
}

func (s *closingSpy) open(_ context.Context, _ terminal.Size) (terminal.Process, error) {
	process := newFakeProcess()
	process.onHangup = func(p *fakeProcess) { p.exit(transportLost) }
	s.mutex.Lock()
	s.processes = append(s.processes, process)
	s.mutex.Unlock()
	return process, nil
}

func (s *closingSpy) count() int {
	s.mutex.Lock()
	defer s.mutex.Unlock()
	return len(s.processes)
}

func TestClosingAConsoleDoesNotPromiseToDialAgain(t *testing.T) {
	spy := &closingSpy{}
	registry, _ := newFastRegistry()
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "gateway", Title: "gateway", Open: spy.open,
	})
	if err != nil {
		t.Fatal(err)
	}

	if err := registry.Close(session.ID()); err != nil {
		t.Fatal(err)
	}

	testwait.Until(t, func() bool { return !session.Live() })
	if strings.Contains(string(snapshotOf(session)), "再接続します") {
		t.Errorf("closed session announced a reconnect that will not occur:\n%s", snapshotOf(session))
	}
	if spy.count() != 1 {
		t.Errorf("開き直しに行った回数 = %d, want 1（閉じたのだから行かない）", spy.count())
	}
}

func TestAConsoleThePersonClosedLeavesTheList(t *testing.T) {
	spy := &closingSpy{}
	registry, _ := newFastRegistry()
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "gateway", Title: "gateway", Open: spy.open,
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := registry.Close(session.ID()); err != nil {
		t.Fatal(err)
	}

	testwait.Until(t, func() bool { return len(registry.Sessions()) == 0 })
}

func TestAConsoleThatDroppedStaysToBeRead(t *testing.T) {
	spy := &openSpy{}
	registry, _ := newFastRegistry()
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "gateway", Title: "gateway", Open: spy.open,
	})
	if err != nil {
		t.Fatal(err)
	}

	for attempt := 0; attempt <= terminal.MaxReconnects; attempt++ {
		testwait.Until(t, func() bool { return spy.count() >= attempt+1 })
		spy.at(attempt).exit(transportLost)
	}

	testwait.Until(t, func() bool { return !session.Live() })
	if len(registry.Sessions()) != 1 {
		t.Errorf("sessions = %d, want the dropped console kept so its reason can be read", len(registry.Sessions()))
	}
}

func TestChoosingNoReconnectEndsTheSessionAtOnce(t *testing.T) {
	spy := &openSpy{}
	registry, _ := newFastRegistry()
	registry.ReconnectLimit = func() int { return 0 }
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "gateway", Title: "gateway", Open: spy.open,
	})
	if err != nil {
		t.Fatal(err)
	}

	spy.at(0).exit(transportLost)

	testwait.Until(t, func() bool { return !session.Live() })
	if spy.count() != 1 {
		t.Errorf("開き直しを %d 回試みた。0 を選んだのに繋ぎ直している", spy.count())
	}
	if strings.Contains(string(snapshotOf(session)), "上限に達しました") {
		t.Errorf("繋ぎ直さない設定なのに、諦めたと書いた:\n%s", snapshotOf(session))
	}
}

func TestLoweringTheReconnectCountStopsASessionAlreadyTrying(t *testing.T) {
	spy := &openSpy{failUpTo: 99}
	registry, _ := newRegistry(terminal.DefaultLimits())
	registry.ReconnectDelay = func(int) time.Duration { return 60 * time.Millisecond }

	var allowed atomic.Int64
	allowed.Store(int64(terminal.MaxReconnects))
	registry.ReconnectLimit = func() int { return int(allowed.Load()) }

	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "gateway", Title: "gateway", Open: spy.open,
	})
	if err != nil {
		t.Fatal(err)
	}

	spy.at(0).exit(transportLost)
	testwait.Until(t, func() bool { return spy.count() >= 2 })
	if !session.Live() {
		t.Fatal("まだ粘っているはずが、もう終わっていた")
	}

	allowed.Store(0)
	testwait.Until(t, func() bool { return !session.Live() })
}

func TestReconnectCountsOutsideTheRangeFallBackToTheCeiling(t *testing.T) {
	if terminal.NormaliseReconnects(-1) != terminal.MaxReconnects ||
		terminal.NormaliseReconnects(99) != terminal.MaxReconnects {
		t.Error("範囲の外が既定へ戻っていない")
	}
	if terminal.NormaliseReconnects(0) != 0 {
		t.Error("0 が既定へ戻された。切る道が無くなる")
	}
}

func TestStopReconnectingDuringTheHandshakeEndsTheSessionInsteadOfDroppingInput(t *testing.T) {
	spy := &readyOpenSpy{}
	registry, _ := newFastRegistry()
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "gateway", Title: "gateway", Open: spy.open,
	})
	if err != nil {
		t.Fatal(err)
	}
	spy.at(0).finishOpen(nil)
	testwait.Until(t, func() bool { return session.View().State == terminal.StateConnected })

	spy.at(0).exit(transportLost)
	// reopen は代わりの process を返した。ユーザーが止めるよう求めた時点で、そのハンドシェイク（Ready）はまだ終わって
	// いない。
	testwait.Until(t, func() bool { return spy.count() >= 2 })
	testwait.Until(t, func() bool { return session.View().State == terminal.StateReconnecting })
	if err := session.StopReconnecting(); err != nil {
		t.Fatalf("StopReconnecting during handshake: %v", err)
	}
	if spy.at(1).forceCount() == 0 {
		t.Fatal("the handshaking process was left running")
	}
	spy.at(1).finishOpen(nil)
	testwait.Until(t, func() bool { return session.View().State == terminal.StateExited })
	view := session.View()
	if view.Problem != "reconnect_stopped" || view.Exited == nil {
		t.Fatalf("view after stop = state %s problem %q exited %v", view.State, view.Problem, view.Exited)
	}
	if _, err := session.Write([]byte("ls\r")); !errors.Is(err, terminal.ErrExited) {
		t.Fatalf("Write after stop = %v, want ErrExited", err)
	}
}

// 自動再接続の試みだけに印が付く。最初に開くときと［再接続］の操作は、ユーザーが
// いま接続を求めているので印を付けない。接続を開く側は、これを見て、ユーザーが
// 止めたもの（切断した VPN ルートなど）を自動再接続では起動し直さない。
func TestOnlyAutomaticReconnectAttemptsAreMarked(t *testing.T) {
	spy := &openSpy{}
	registry, _ := newFastRegistry()
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "gateway", Title: "gateway", Open: spy.open,
	})
	if err != nil {
		t.Fatal(err)
	}
	spy.at(0).exit(transportLost)
	testwait.Until(t, func() bool { return spy.count() >= 2 })
	spy.at(1).exit(terminal.ExitInfo{Code: 0})
	testwait.Until(t, func() bool { return !session.Live() })
	if _, err := registry.Reconnect(context.Background(), session.ID()); err != nil {
		t.Fatal(err)
	}
	testwait.Until(t, func() bool { return spy.count() >= 3 })

	for index, want := range []bool{false, true, false} {
		if got := spy.automaticAt(index); got != want {
			t.Errorf("open #%d automatic = %v, want %v", index, got, want)
		}
	}
}

// 再接続を止めたときの1行は、理由ごとに差し替えられる。差し替えが無い理由には、
// 設定を直すよう促す既定の文を書く。
func TestTheReconnectStopNoticeFollowsTheReason(t *testing.T) {
	for _, test := range []struct {
		problem string
		want    string
	}{
		{"vpn_route_disconnected", "VPNルートが切断されたため"},
		{"identity_unavailable", "設定を修正しない限り同じ理由で失敗するため"},
	} {
		t.Run(test.problem, func(t *testing.T) {
			spy := &readyOpenSpy{}
			registry, _ := newFastRegistry()
			session, err := registry.Open(context.Background(), terminal.Spec{
				Kind: terminal.KindSSH, Alias: "gateway", Title: "gateway", Open: spy.open,
				ReconnectError: func(error) (bool, string) { return false, test.problem },
				ReconnectStopNotice: func(problem string) string {
					if problem == "vpn_route_disconnected" {
						return "VPNルートが切断されたため、自動再接続を停止しました。"
					}
					return ""
				},
			})
			if err != nil {
				t.Fatal(err)
			}
			spy.at(0).finishOpen(nil)
			testwait.Until(t, func() bool { return session.View().State == terminal.StateConnected })
			spy.at(0).exit(transportLost)
			testwait.Until(t, func() bool { return spy.count() == 2 })
			spy.at(1).finishOpen(errors.New("refused"))
			spy.at(1).exit(terminal.ExitInfo{Code: 255})

			testwait.Until(t, func() bool { return !session.Live() })
			if output := string(snapshotOf(session)); !strings.Contains(output, test.want) {
				t.Fatalf("output = %q, want %q", output, test.want)
			}
		})
	}
}

// 画面は、始まりと終わりの差で「起動直後に終了」を決める。ホスト鍵の確認やパスワードの入力に掛かった時間を含めると、
// ログインの直後に終わったシェルを見分けられない。
func TestAShellStartsWhenItsConnectionBecomesReady(t *testing.T) {
	var clock atomic.Int64
	opened := time.Date(2026, 12, 23, 9, 0, 0, 0, time.UTC)
	registry, _ := newFastRegistry()
	registry.Now = func() time.Time { return opened.Add(time.Duration(clock.Load())) }
	spy := &readyOpenSpy{}
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "pelican", Title: "pelican", Open: spy.open,
	})
	if err != nil {
		t.Fatal(err)
	}
	if started := session.View().Started; !started.Equal(opened) {
		t.Fatalf("接続中の始まりの時刻 = %v, want 開いた時刻 %v", started, opened)
	}

	typedPassword := 5 * time.Second
	clock.Store(int64(typedPassword))
	spy.at(0).finishOpen(nil)
	testwait.Until(t, func() bool { return session.View().State == terminal.StateConnected })
	if started, want := session.View().Started, opened.Add(typedPassword); !started.Equal(want) {
		t.Fatalf("つながったあとの始まりの時刻 = %v, want %v", started, want)
	}
}

func TestAFirstConnectionThatFailsItsHandshakeExitsWithoutReconnecting(t *testing.T) {
	spy := &readyOpenSpy{}
	registry, _ := newFastRegistry()
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "gateway", Title: "gateway", Open: spy.open,
		ReconnectError: func(error) (bool, string) { return true, "reconnect_failed" },
	})
	if err != nil {
		t.Fatal(err)
	}

	spy.at(0).finishOpen(errors.New("connection refused"))
	spy.at(0).exit(terminal.ExitInfo{Code: 255})

	testwait.Until(t, func() bool { return !session.Live() })
	if calls := spy.count(); calls != 1 {
		t.Fatalf("open calls = %d, want only the first connection", calls)
	}
	view := session.View()
	if view.State != terminal.StateExited || view.Problem != "connect_failed" {
		t.Fatalf("state/problem = %q/%q, want exited/connect_failed", view.State, view.Problem)
	}
	if output := string(snapshotOf(session)); strings.Contains(output, "SSH接続が切断されました") {
		t.Fatalf("a connection that never connected was reported as lost: %q", output)
	}
}

func TestAFirstConnectionThatNeedsUserActionExitsWithoutTheStopNotice(t *testing.T) {
	spy := &readyOpenSpy{}
	registry, _ := newFastRegistry()
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "gateway", Title: "gateway", Open: spy.open,
		ReconnectError: func(error) (bool, string) { return false, "authentication_rejected" },
	})
	if err != nil {
		t.Fatal(err)
	}

	spy.at(0).finishOpen(errors.New("unable to authenticate"))
	spy.at(0).exit(terminal.ExitInfo{Code: 255})

	testwait.Until(t, func() bool { return !session.Live() })
	if problem := session.View().Problem; problem != "authentication_rejected" {
		t.Fatalf("problem = %q, want the classified reason", problem)
	}
	if output := string(snapshotOf(session)); strings.Contains(output, "自動再接続を停止しました") {
		t.Fatalf("a connection that never reconnected said it stopped reconnecting: %q", output)
	}
}

func TestAManualReconnectThatFailsItsHandshakeExitsWithoutReconnecting(t *testing.T) {
	spy := &readyOpenSpy{}
	registry, _ := newFastRegistry()
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "gateway", Title: "gateway", Open: spy.open,
		ReconnectError: func(error) (bool, string) { return true, "reconnect_failed" },
	})
	if err != nil {
		t.Fatal(err)
	}
	spy.at(0).finishOpen(nil)
	testwait.Until(t, func() bool { return session.View().State == terminal.StateConnected })
	spy.at(0).exit(terminal.ExitInfo{Code: 0})
	testwait.Until(t, func() bool { return !session.Live() })

	if _, err := registry.Reconnect(context.Background(), session.ID()); err != nil {
		t.Fatalf("Reconnect = %v", err)
	}
	testwait.Until(t, func() bool { return spy.count() == 2 })
	spy.at(1).finishOpen(errors.New("connection refused"))
	spy.at(1).exit(terminal.ExitInfo{Code: 255})

	testwait.Until(t, func() bool { return !session.Live() })
	if calls := spy.count(); calls != 2 {
		t.Fatalf("open calls = %d, want the first connection and the manual reconnect", calls)
	}
	if problem := session.View().Problem; problem != "connect_failed" {
		t.Fatalf("problem = %q, want connect_failed", problem)
	}
}

// 手動の再接続は再試行しない。Ready の前に開けなかった失敗も、Ready で失敗した
// ときと同じく connect_failed で表し、「上限まで再試行します」の文を選ばせない。
func TestAManualReconnectThatCannotOpenReportsConnectFailed(t *testing.T) {
	spy := &openSpy{failUpTo: 2}
	registry, _ := newFastRegistry()
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "gateway", Title: "gateway", Open: spy.open,
		ReconnectError: func(error) (bool, string) { return true, "reconnect_failed" },
	})
	if err != nil {
		t.Fatal(err)
	}
	spy.at(0).exit(terminal.ExitInfo{Code: 0})
	testwait.Until(t, func() bool { return !session.Live() })

	if _, err := registry.Reconnect(context.Background(), session.ID()); err == nil {
		t.Fatal("Reconnect succeeded although the connection could not be opened")
	}
	if problem := session.View().Problem; problem != "connect_failed" {
		t.Fatalf("problem = %q, want connect_failed", problem)
	}
}

func TestOnlyTheFirstReconnectWaitSaysTheConnectionDropped(t *testing.T) {
	spy := &openSpy{failUpTo: 2}
	registry, _ := newRegistry(terminal.DefaultLimits())
	registry.ReconnectDelay = func(int) time.Duration { return time.Millisecond }
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "gateway", Title: "gateway", Open: spy.open,
	})
	if err != nil {
		t.Fatal(err)
	}
	spy.at(0).exit(transportLost)
	testwait.Until(t, func() bool { return session.View().State == terminal.StateConnected && spy.count() == 3 })

	output := string(snapshotOf(session))
	if strings.Count(output, "SSH接続が切断されました") != 1 || strings.Count(output, "再接続できませんでした") != 1 {
		t.Fatalf("reconnect notices = %q, want one drop and one failed attempt", output)
	}
	if err := registry.Close(session.ID()); err != nil {
		t.Fatal(err)
	}
	testwait.Until(t, func() bool { return !session.Live() })
}

// つながり直したシェルが10秒たたずにまた切れたときは、試した回数は持ち越すが、試みが失敗したわけではない。
// 待つ行は、最初の切断と同じく「切断されました」と言う。
func TestADropSoonAfterAReconnectSaysTheConnectionDroppedAgain(t *testing.T) {
	spy := &openSpy{}
	registry, _ := newRegistry(terminal.DefaultLimits())
	registry.ReconnectDelay = func(int) time.Duration { return time.Millisecond }
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "dunlin", Title: "dunlin", Open: spy.open,
	})
	if err != nil {
		t.Fatal(err)
	}
	spy.at(0).exit(transportLost)
	testwait.Until(t, func() bool { return session.View().State == terminal.StateConnected && spy.count() == 2 })
	spy.at(1).exit(transportLost)
	testwait.Until(t, func() bool { return session.View().State == terminal.StateConnected && spy.count() == 3 })

	output := string(snapshotOf(session))
	if strings.Count(output, "SSH接続が切断されました") != 2 || strings.Contains(output, "再接続できませんでした") {
		t.Fatalf("reconnect notices = %q, want the connection to drop twice and no failed attempt", output)
	}
	if !strings.Contains(output, "（2/5）") {
		t.Fatalf("reconnect notices = %q, want the second wait counted as the second attempt", output)
	}
	if err := registry.Close(session.ID()); err != nil {
		t.Fatal(err)
	}
	testwait.Until(t, func() bool { return !session.Live() })
}

// あきらめたセッションの最後の行は、つなぎ直し方を言う。理由の行のあとに書く。
func TestAReconnectThatGaveUpEndsWithTheWayToConnectAgain(t *testing.T) {
	first := newFakeProcess()
	opens := 0
	registry := &terminal.Registry{
		ReconnectDelay: func(int) time.Duration { return time.Millisecond },
		ReconnectLimit: func() int { return 1 },
	}
	session, err := registry.Open(t.Context(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "web-01",
		Open: func(context.Context, terminal.Size) (terminal.Process, error) {
			opens++
			if opens == 1 {
				return first, nil
			}
			return nil, errors.New("connection refused")
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	first.exit(transportLost)
	<-session.Done()
	requireInOrder(t, snapshotOf(session), "再接続できる回数の上限に達しました", "Enterで再接続します")
}

func TestAShellThatExitedDoesNotOfferToConnectAgain(t *testing.T) {
	process := newFakeProcess()
	registry := &terminal.Registry{}
	session, err := registry.Open(t.Context(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "web-01",
		Open: func(context.Context, terminal.Size) (terminal.Process, error) { return process, nil },
	})
	if err != nil {
		t.Fatal(err)
	}
	process.exit(terminal.ExitInfo{Code: 0})
	<-session.Done()
	if strings.Contains(string(snapshotOf(session)), "Enterで再接続します") {
		t.Fatalf("a shell that exited by itself offers to reconnect: %q", snapshotOf(session))
	}
}

func TestAConnectionThatFailedKeepsTheReasonInItsProblem(t *testing.T) {
	process := newReadyProcess()
	refused := errors.New("refused")
	registry := &terminal.Registry{}
	session, err := registry.Open(t.Context(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "web-01",
		Open:           func(context.Context, terminal.Size) (terminal.Process, error) { return process, nil },
		ReconnectError: func(error) (bool, string) { return true, "connect_refused" },
	})
	if err != nil {
		t.Fatal(err)
	}
	process.finishOpen(refused)
	process.exit(terminal.ExitInfo{Code: 255})
	<-session.Done()
	if got := session.View().Problem; got != "connect_refused" {
		t.Fatalf("Problem = %q, want the reason", got)
	}
	requireInOrder(t, snapshotOf(session), "Enterで再接続します")
}
