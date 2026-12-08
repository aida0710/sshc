package terminal_test

import (
	"context"
	"errors"
	"slices"
	"sync"
	"testing"
	"time"

	"sshc/internal/terminal"
	"sshc/internal/testwait"
)

// manualTimers は、閉じたセッションの期限を、テストが呼んだときにだけ来させる。
type manualTimers struct {
	mutex  sync.Mutex
	timers []*manualTimer
}

type manualTimer struct {
	wait    time.Duration
	fire    func()
	stopped bool
	fired   bool
}

func (m *manualTimers) afterFunc(wait time.Duration, fire func()) func() bool {
	m.mutex.Lock()
	defer m.mutex.Unlock()
	timer := &manualTimer{wait: wait, fire: fire}
	m.timers = append(m.timers, timer)
	return func() bool {
		m.mutex.Lock()
		defer m.mutex.Unlock()
		if timer.fired || timer.stopped {
			return false
		}
		timer.stopped = true
		return true
	}
}

// fireAt は、index 番目に始めた期限を来させる。止めた期限でも呼ぶ（止めたあとに呼び出しが始まっていた場合）。
func (m *manualTimers) fireAt(index int) {
	m.mutex.Lock()
	timer := m.timers[index]
	timer.fired = true
	m.mutex.Unlock()
	timer.fire()
}

func (m *manualTimers) waits() []time.Duration {
	m.mutex.Lock()
	defer m.mutex.Unlock()
	waits := make([]time.Duration, 0, len(m.timers))
	for _, timer := range m.timers {
		waits = append(waits, timer.wait)
	}
	return waits
}

func newUndoRegistry(t *testing.T, length time.Duration) (*terminal.Registry, *fakeStarter, *manualTimers) {
	t.Helper()
	registry, starter := newRegistry(terminal.Limits{MaxSessions: 4, Scrollback: 1 << 10})
	timers := &manualTimers{}
	registry.UndoCloseTime = func() time.Duration { return length }
	registry.AfterFunc = timers.afterFunc
	moment := time.Date(2026, 12, 8, 9, 0, 0, 0, time.UTC)
	registry.Now = func() time.Time { return moment }
	return registry, starter, timers
}

func listedIDs(registry *terminal.Registry) []string {
	var ids []string
	for _, view := range registry.Sessions() {
		ids = append(ids, view.ID)
	}
	return ids
}

func TestAClosedSessionLeavesTheListButKeepsRunningUntilItsTimeRunsOut(t *testing.T) {
	registry, starter, timers := newUndoRegistry(t, 30*time.Second)
	kept := openShell(t, registry)
	closing := openShell(t, registry)
	process := starter.last()

	if err := registry.CloseWithUndo(closing.ID()); err != nil {
		t.Fatal(err)
	}
	if got := listedIDs(registry); !slices.Equal(got, []string{kept.ID()}) {
		t.Fatalf("listed = %v, want only the session left open", got)
	}
	if _, ok := registry.Lookup(closing.ID()); ok {
		t.Fatal("a closed session could still be looked up by its ID")
	}
	if process.forceCount() != 0 || !closing.Live() {
		t.Fatal("the closed session's process was stopped before its time ran out")
	}
	closed := registry.ClosedSessions()
	if len(closed) != 1 || closed[0].ID != closing.ID() || closed[0].Title != "zsh" || closed[0].Remaining != 30*time.Second {
		t.Fatalf("closed = %+v", closed)
	}

	timers.fireAt(0)
	if process.forceCount() != 1 {
		t.Fatalf("forces = %d after the time ran out, want 1", process.forceCount())
	}
	if len(registry.ClosedSessions()) != 0 {
		t.Fatal("the stopped session could still be brought back")
	}
	if err := registry.UndoClose(closing.ID()); !errors.Is(err, terminal.ErrNothingToUndo) {
		t.Fatalf("UndoClose() after the time ran out = %v, want ErrNothingToUndo", err)
	}
}

func TestUndoingACloseBringsTheSameSessionBackToItsPlaceWithItsOutput(t *testing.T) {
	registry, starter, timers := newUndoRegistry(t, time.Minute)
	first := openShell(t, registry)
	middle := openShell(t, registry)
	process := starter.last()
	last := openShell(t, registry)
	process.feed("before close\r\n")
	testwait.Until(t, func() bool { return string(snapshotOf(middle)) == "before close\r\n" })

	if err := registry.CloseWithUndo(middle.ID()); err != nil {
		t.Fatal(err)
	}
	// 閉じているあいだに出た出力も、戻したときに読める。
	process.feed("while closed\r\n")
	testwait.Until(t, func() bool { return string(snapshotOf(middle)) == "before close\r\nwhile closed\r\n" })

	if err := registry.UndoClose(middle.ID()); err != nil {
		t.Fatal(err)
	}
	if got := listedIDs(registry); !slices.Equal(got, []string{first.ID(), middle.ID(), last.ID()}) {
		t.Fatalf("listed = %v, want the session back between its neighbours", got)
	}
	if found, ok := registry.Lookup(middle.ID()); !ok || found != middle {
		t.Fatal("the session brought back is not the same session")
	}
	// 戻したあとに期限が来ても、もう止めない。
	timers.fireAt(0)
	if process.forceCount() != 0 || !middle.Live() {
		t.Fatal("a session brought back was stopped when its old time ran out")
	}
}

func TestAClosedSessionAlreadyStoppedByItsTimeCannotComeBackEvenIfTheUndoArrivesAtTheSameMoment(t *testing.T) {
	registry, starter, timers := newUndoRegistry(t, time.Minute)
	session := openShell(t, registry)
	process := starter.last()
	if err := registry.CloseWithUndo(session.ID()); err != nil {
		t.Fatal(err)
	}

	var wait sync.WaitGroup
	var undoErr error
	wait.Add(2)
	go func() {
		defer wait.Done()
		timers.fireAt(0)
	}()
	go func() {
		defer wait.Done()
		undoErr = registry.UndoClose(session.ID())
	}()
	wait.Wait()

	brought := undoErr == nil
	_, listed := registry.Lookup(session.ID())
	stopped := process.forceCount() == 1
	if brought == stopped || listed != brought {
		t.Fatalf("undo err = %v, listed = %v, stopped = %v: exactly one of the undo and the stop must win", undoErr, listed, stopped)
	}
}

func TestClosingAgainAfterAnUndoStartsAFreshTimeThatTheFirstOneCannotCut(t *testing.T) {
	registry, starter, timers := newUndoRegistry(t, time.Minute)
	session := openShell(t, registry)
	process := starter.last()
	if err := registry.CloseWithUndo(session.ID()); err != nil {
		t.Fatal(err)
	}
	if err := registry.UndoClose(session.ID()); err != nil {
		t.Fatal(err)
	}
	if err := registry.CloseWithUndo(session.ID()); err != nil {
		t.Fatal(err)
	}

	timers.fireAt(0)
	if process.forceCount() != 0 {
		t.Fatal("the first close's time stopped the session closed a second time")
	}
	if err := registry.UndoClose(session.ID()); err != nil {
		t.Fatalf("UndoClose() within the second close's time = %v", err)
	}
}

func TestASessionWhoseProgramEndsWhileClosedComesBackEnded(t *testing.T) {
	registry, starter, _ := newUndoRegistry(t, time.Minute)
	session := openShell(t, registry)
	process := starter.last()
	if err := registry.CloseWithUndo(session.ID()); err != nil {
		t.Fatal(err)
	}
	process.exit(terminal.ExitInfo{Code: 0})
	testwait.Until(t, func() bool { return session.Exit() != nil })

	if err := registry.UndoClose(session.ID()); err != nil {
		t.Fatal(err)
	}
	if got := listedIDs(registry); !slices.Equal(got, []string{session.ID()}) {
		t.Fatalf("listed = %v, want the ended session back", got)
	}
}

func TestClosedSessionsDoNotCountAgainstTheLimitButBringingOneBackAtTheLimitIsRefused(t *testing.T) {
	registry, _, _ := newUndoRegistry(t, time.Minute)
	registry.Limits = func() terminal.Limits { return terminal.Limits{MaxSessions: 1, Scrollback: 1 << 10} }
	closed := openShell(t, registry)
	if err := registry.CloseWithUndo(closed.ID()); err != nil {
		t.Fatal(err)
	}
	// 閉じて空けた枠に、新しいセッションを開ける。
	opened := openShell(t, registry)

	if err := registry.UndoClose(closed.ID()); !errors.Is(err, terminal.ErrSessionLimit) {
		t.Fatalf("UndoClose() at the limit = %v, want ErrSessionLimit", err)
	}
	if len(registry.ClosedSessions()) != 1 {
		t.Fatal("a refused undo dropped the closed session")
	}
	if err := registry.Close(opened.ID()); err != nil {
		t.Fatal(err)
	}
	if err := registry.UndoClose(closed.ID()); err != nil {
		t.Fatalf("UndoClose() once there is room = %v", err)
	}
}

func TestClosingWithUndoTurnedOffStopsTheSessionAtOnce(t *testing.T) {
	registry, starter, timers := newUndoRegistry(t, 0)
	session := openShell(t, registry)
	process := starter.last()

	if err := registry.CloseWithUndo(session.ID()); err != nil {
		t.Fatal(err)
	}
	if process.forceCount() != 1 || len(timers.waits()) != 0 || len(registry.ClosedSessions()) != 0 {
		t.Fatalf("forces = %d, timers = %v: undo off must stop at once and keep nothing", process.forceCount(), timers.waits())
	}
}

func TestTheUndoTimeIsKeptWithinItsRange(t *testing.T) {
	for _, example := range []struct {
		set, want time.Duration
	}{
		{set: 0, want: 0},
		{set: time.Second, want: terminal.MinUndoCloseTime},
		{set: 45 * time.Second, want: 45 * time.Second},
		{set: time.Hour, want: terminal.MaxUndoCloseTime},
	} {
		registry, _, timers := newUndoRegistry(t, example.set)
		session := openShell(t, registry)
		if err := registry.CloseWithUndo(session.ID()); err != nil {
			t.Fatal(err)
		}
		want := []time.Duration{example.want}
		if example.want == 0 {
			want = []time.Duration{}
		}
		if got := timers.waits(); !slices.Equal(got, want) {
			t.Errorf("set %v: timers = %v, want %v", example.set, got, want)
		}
	}
}

func TestClosedSessionsAreListedNewestFirst(t *testing.T) {
	registry, _, _ := newUndoRegistry(t, time.Minute)
	clock := time.Date(2026, 12, 8, 9, 0, 0, 0, time.UTC)
	registry.Now = func() time.Time { return clock }
	older := openShell(t, registry)
	newer := openShell(t, registry)
	if err := registry.CloseWithUndo(older.ID()); err != nil {
		t.Fatal(err)
	}
	clock = clock.Add(10 * time.Second)
	if err := registry.CloseWithUndo(newer.ID()); err != nil {
		t.Fatal(err)
	}

	closed := registry.ClosedSessions()
	if len(closed) != 2 || closed[0].ID != newer.ID() || closed[1].ID != older.ID() {
		t.Fatalf("closed = %+v, want the newer close first", closed)
	}
	if closed[0].Remaining != time.Minute || closed[1].Remaining != 50*time.Second {
		t.Fatalf("remaining = %v, %v", closed[0].Remaining, closed[1].Remaining)
	}
}

func TestStoppingTheEngineStopsTheClosedSessionsWithoutWaitingForTheirTime(t *testing.T) {
	registry, starter, timers := newUndoRegistry(t, 5*time.Minute)
	session := openShell(t, registry)
	process := starter.last()
	if err := registry.CloseWithUndo(session.ID()); err != nil {
		t.Fatal(err)
	}

	registry.BeginShutdown()
	if err := registry.Wait(); err != nil {
		t.Fatal(err)
	}
	if session.Exit() == nil {
		t.Fatal("the engine stopped without stopping the closed session")
	}
	if err := registry.UndoClose(session.ID()); !errors.Is(err, terminal.ErrShuttingDown) {
		t.Fatalf("UndoClose() while stopping = %v, want ErrShuttingDown", err)
	}
	// 止まったあとに来た期限は何もしない。
	timers.fireAt(0)
	if process.forceCount() != 0 {
		t.Fatalf("forces = %d: the late time forced a session the shutdown had already hung up", process.forceCount())
	}
}

func TestAClosedSessionIsNotReopenedAfterTheEngineRestarts(t *testing.T) {
	registry, _, _ := newUndoRegistry(t, time.Minute)
	kept := openShell(t, registry)
	closed := openShell(t, registry)
	if err := registry.CloseWithUndo(closed.ID()); err != nil {
		t.Fatal(err)
	}

	reopenings := registry.Reopenings()
	if len(reopenings) != 1 {
		t.Fatalf("reopenings = %+v, want only the session left open (%s)", reopenings, kept.ID())
	}
}

func TestAClosedSessionMovesWithItsWorkspaceWhenThatWorkspaceIsDeleted(t *testing.T) {
	registry, _, _ := newUndoRegistry(t, time.Minute)
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindShell, Title: "zsh", Workspace: "mirage", Command: terminal.Command{Path: "/bin/zsh"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := registry.CloseWithUndo(session.ID()); err != nil {
		t.Fatal(err)
	}

	registry.MoveWorkspaceSessions("mirage", "pelican")
	if err := registry.UndoClose(session.ID()); err != nil {
		t.Fatal(err)
	}
	if got := session.Workspace(); got != "pelican" {
		t.Fatalf("workspace = %q, want the workspace its sessions moved to", got)
	}
}
