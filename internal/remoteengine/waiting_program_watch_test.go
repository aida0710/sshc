package remoteengine

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"sshc/internal/terminal"
	"sshc/internal/testwait"
)

// fakeWaitingPrograms は、本物（httpserver の WaitingPrograms）と同じく、after が今の revision なら変わるまで答えを
// 待たせる。
type fakeWaitingPrograms struct {
	mutex    sync.Mutex
	list     waitingProgramsWire
	changes  int
	locked   bool
	changed  chan struct{}
	answered atomic.Int32
}

func (f *fakeWaitingPrograms) set(change func()) {
	f.mutex.Lock()
	defer f.mutex.Unlock()
	change()
	f.changes++
	if f.changed != nil {
		close(f.changed)
	}
	f.changed = make(chan struct{})
}

func (f *fakeWaitingPrograms) replace(programs ...waitingProgramWire) {
	f.set(func() { f.list.Programs = programs })
}

func (f *fakeWaitingPrograms) lock(locked bool) { f.set(func() { f.locked = locked }) }

func (f *fakeWaitingPrograms) serve(w http.ResponseWriter, r *http.Request) {
	for {
		f.mutex.Lock()
		if f.changed == nil {
			f.changed = make(chan struct{})
		}
		list, locked, changed := f.list, f.locked, f.changed
		list.Revision = fmt.Sprint("r", f.changes)
		f.mutex.Unlock()
		if locked {
			f.answered.Add(1)
			w.WriteHeader(http.StatusConflict)
			fmt.Fprint(w, `{"code":"vault_locked"}`)
			return
		}
		if list.Revision != r.URL.Query().Get("after") {
			f.answered.Add(1)
			_ = json.NewEncoder(w).Encode(list)
			return
		}
		select {
		case <-changed:
		case <-r.Context().Done():
			return
		}
	}
}

func waitOf(sessionID, message string, began time.Time) waitingProgramWire {
	program := waitingProgramWire{SessionID: sessionID, SessionTitle: "Claude Code"}
	program.Status.Kind, program.Status.Message, program.Status.ChangedAt = terminal.ProgramStatusPermission, message, began
	return program
}

var waitBegan = time.Date(2026, time.December, 8, 9, 0, 0, 0, time.UTC)

// reportedChange は、WaitingProgramWatch.Changed が受け取ったもの1つである。
type reportedChange struct {
	runTarget RunTarget
	change    terminal.BlockedProgramChange
}

func (r reportedChange) String() string {
	if r.change.Status == nil {
		return fmt.Sprintf("%s: %s no longer waits", r.runTarget.Alias, r.change.SessionID)
	}
	return fmt.Sprintf("%s: %s waits (%s)", r.runTarget.Alias, r.change.SessionID, r.change.Status.Message)
}

// watchedEngine は、接続先のエンジンと、その待っているプログラムを見る Manager である。
type watchedEngine struct {
	remote   *fakeRemoteEngine
	manager  *Manager
	reported chan reportedChange
	links    chan *handoffLink
	connects atomic.Int32
}

func newWatchedEngine(t *testing.T) *watchedEngine {
	t.Helper()
	watched := &watchedEngine{remote: newFakeRemoteEngine(t), reported: make(chan reportedChange, 8), links: make(chan *handoffLink, 8)}
	watched.manager = NewManager(ManagerOptions{
		Store: newStore(t), LocalVersion: "v9",
		Connect: func(context.Context, string) (Link, error) {
			watched.connects.Add(1)
			link := &handoffLink{fakeLink: newFakeLink(watched.remote.server.URL+"/#x", 0), handoff: watched.remote.handoffDocument("v9")}
			watched.links <- link
			return link, nil
		},
		WaitingPrograms: &WaitingProgramWatch{
			Changed: func(runTarget RunTarget, change terminal.BlockedProgramChange) {
				watched.reported <- reportedChange{runTarget, change}
			},
			NetworkFailure: func(error) bool { return true },
		},
	})
	t.Cleanup(watched.manager.Close)
	return watched
}

func (w *watchedEngine) add(t *testing.T) {
	t.Helper()
	if _, err := w.manager.AddEngine(context.Background(), "r100"); err != nil {
		t.Fatal(err)
	}
}

func (w *watchedEngine) expect(t *testing.T, want string) {
	t.Helper()
	if got := (<-w.reported).String(); got != want {
		t.Fatalf("reported %q, want %q", got, want)
	}
}

func TestAWaitOnAnEngineTheScreenReachedIsReportedWhenItBeginsAndWhenItEnds(t *testing.T) {
	watched := newWatchedEngine(t)
	watched.add(t)

	watched.remote.waiting.replace(waitOf("one", "approve Bash", waitBegan))
	watched.expect(t, "r100: one waits (approve Bash)")
	watched.remote.waiting.replace(waitOf("one", "approve Bash", waitBegan), waitOf("two", "which branch?", waitBegan))
	watched.expect(t, "r100: two waits (which branch?)")
	watched.remote.waiting.replace(waitOf("two", "which branch?", waitBegan))
	watched.expect(t, "r100: one no longer waits")
	if connects := watched.connects.Load(); connects != 1 {
		t.Fatalf("connected %d times, want the one connection the screen opened", connects)
	}
}

func TestTheNextWaitOfASessionIsReportedAlthoughItsEndWasNotSeen(t *testing.T) {
	watched := newWatchedEngine(t)
	watched.remote.waiting.replace(waitOf("one", "approve Bash", waitBegan))
	watched.add(t)
	watched.expect(t, "r100: one waits (approve Bash)")

	watched.remote.waiting.replace(waitOf("one", "approve Edit", waitBegan.Add(time.Minute)))
	watched.expect(t, "r100: one waits (approve Edit)")
}

func TestAWaitIsReportedOnceAlthoughTheConnectionWasLost(t *testing.T) {
	watched := newWatchedEngine(t)
	watched.remote.waiting.replace(waitOf("one", "approve Bash", waitBegan))
	watched.add(t)
	watched.expect(t, "r100: one waits (approve Bash)")

	// 接続が切れると、その上の要求も切れる。つなぎ直して、残っている待ちを読み直す。
	_ = (<-watched.links).Close()
	watched.remote.server.CloseClientConnections()
	<-watched.links
	watched.remote.waiting.replace(waitOf("one", "approve Bash", waitBegan), waitOf("two", "which branch?", waitBegan))
	watched.expect(t, "r100: two waits (which branch?)")
}

func TestALockedVaultIsWaitedForUntilTheScreenUnlocksIt(t *testing.T) {
	watched := newWatchedEngine(t)
	watched.remote.waiting.replace(waitOf("one", "approve Bash", waitBegan))
	watched.remote.waiting.lock(true)
	watched.add(t)
	testwait.Until(t, func() bool { return watched.remote.waiting.answered.Load() > 0 })

	watched.remote.waiting.lock(false)
	if err := watched.manager.UnlockVault(context.Background(), "r100", fakeVaultPassword); err != nil {
		t.Fatal(err)
	}
	watched.expect(t, "r100: one waits (approve Bash)")
}

func TestRemovingAnEngineReportsThatItsProgramsNoLongerWait(t *testing.T) {
	watched := newWatchedEngine(t)
	watched.remote.waiting.replace(waitOf("one", "approve Bash", waitBegan))
	watched.add(t)
	watched.expect(t, "r100: one waits (approve Bash)")

	if err := watched.manager.RemoveEngine("r100"); err != nil {
		t.Fatal(err)
	}
	watched.expect(t, "r100: one no longer waits")
}

func TestASessionNamedInAFormNoEngineUsesIsNotReported(t *testing.T) {
	watched := newWatchedEngine(t)
	watched.remote.waiting.replace(waitOf("../one", "approve Bash", waitBegan), waitOf("two", "which branch?", waitBegan))
	watched.add(t)
	watched.expect(t, "r100: two waits (which branch?)")
}

// asking は、waitingProgramWatcher の ask が受けた要求1つである。
type asking struct {
	ctx    context.Context
	answer chan error
}

// watchAnsweredByHand は、答えをテストが1つずつ決める watcher を走らせる。reached は溜めないので、送れたことが、
// 次に尋ねるときを待っていることを示す。
func watchAnsweredByHand(t *testing.T, retryInterval time.Duration, watch WaitingProgramWatch) (asked <-chan asking, reached chan<- struct{}) {
	t.Helper()
	asks, reaches := make(chan asking), make(chan struct{})
	watch.Changed = func(RunTarget, terminal.BlockedProgramChange) {}
	watcher := &waitingProgramWatcher{
		runTarget: func() RunTarget { return named("r100") }, watch: watch, retryInterval: retryInterval, reached: reaches,
		ask: func(ctx context.Context, _ string) (waitingProgramsWire, error) {
			request := asking{ctx: ctx, answer: make(chan error, 1)}
			select {
			case asks <- request:
			case <-ctx.Done():
				return waitingProgramsWire{}, ctx.Err()
			}
			select {
			case err := <-request.answer:
				return waitingProgramsWire{}, err
			case <-ctx.Done():
				return waitingProgramsWire{}, ctx.Err()
			}
		},
	}
	ctx, stop := context.WithCancel(context.Background())
	finished := make(chan struct{})
	go func() { defer close(finished); watcher.run(ctx) }()
	t.Cleanup(func() { stop(); <-finished })
	return asks, reaches
}

func TestAnEngineThatNeedsThePersonIsNotAskedUntilTheScreenReachesIt(t *testing.T) {
	for name, failure := range map[string]error{
		"a password nobody saved":         &ConnectError{Err: errors.New("no prompt")},
		"another remote session protocol": &IncompatibleEngineError{Local: "v9", Remote: "v1"},
	} {
		t.Run(name, func(t *testing.T) {
			// 間隔が過ぎたら尋ね直す失敗なら、すぐに次の要求が来る。
			asked, reached := watchAnsweredByHand(t, time.Nanosecond, WaitingProgramWatch{NetworkFailure: func(error) bool { return false }})
			(<-asked).answer <- failure
			select {
			case <-asked:
				t.Fatal("asked again before the screen reached the engine")
			case reached <- struct{}{}:
			}
			<-asked
		})
	}
}

func TestAnUnreachableEngineIsAskedAgainAfterTheIntervalOrWhenTheNetworkChanges(t *testing.T) {
	unreachable := &RemoteRefusalError{Status: http.StatusBadGateway, Code: "remote_engine_unreachable"}
	t.Run("after the interval", func(t *testing.T) {
		asked, _ := watchAnsweredByHand(t, time.Millisecond, WaitingProgramWatch{})
		(<-asked).answer <- unreachable
		<-asked
	})
	t.Run("when the network changes", func(t *testing.T) {
		network := terminal.NewNetworkWatch()
		asked, _ := watchAnsweredByHand(t, time.Hour, WaitingProgramWatch{Network: network})
		(<-asked).answer <- unreachable
		network.SetAvailable(true)
		<-asked
	})
}

func TestNothingIsAskedWithoutANetwork(t *testing.T) {
	network := terminal.NewNetworkWatch()
	asked, reached := watchAnsweredByHand(t, time.Nanosecond, WaitingProgramWatch{Network: network})
	held := <-asked

	network.SetAvailable(false)
	<-held.ctx.Done()
	select {
	case <-asked:
		t.Fatal("asked without a network")
	case reached <- struct{}{}:
	}

	network.SetAvailable(true)
	<-asked
}
