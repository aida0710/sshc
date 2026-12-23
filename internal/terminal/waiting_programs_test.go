package terminal_test

import (
	"context"
	"testing"

	"sshc/internal/terminal"
	"sshc/internal/testwait"
)

const permissionWait = "\x1b]7501;state=blocked:kind=permission:msg=YXBwcm92ZQ\x1b\\"

func waitingShell(t *testing.T) (*terminal.Registry, *terminal.Session, *fakeProcess) {
	t.Helper()
	registry, starter := newRegistry(terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	session := openShell(t, registry)
	return registry, session, starter.last()
}

// afterNow は、今より後の待ちの一覧を聞き始め、答えの届くチャネルを返す。
func afterNow(ctx context.Context, registry *terminal.Registry) <-chan terminal.WaitingPrograms {
	now := registry.WaitingProgramsAfter(ctx, "")
	answered := make(chan terminal.WaitingPrograms, 1)
	go func() { answered <- registry.WaitingProgramsAfter(ctx, now.Revision) }()
	return answered
}

func TestAskingForWaitingProgramsAnswersWhenAWaitBeginsAndWhenItEnds(t *testing.T) {
	registry, session, process := waitingShell(t)

	began := afterNow(t.Context(), registry)
	process.feed(permissionWait)
	waiting := <-began
	if len(waiting.Programs) != 1 || waiting.Programs[0].SessionID != session.ID() || waiting.Programs[0].Status.Message != "approve" {
		t.Fatalf("waiting = %+v, want the session with what it said", waiting.Programs)
	}

	ended := afterNow(t.Context(), registry)
	process.feed("\x1b]7501;state=working\x1b\\")
	if waiting = <-ended; len(waiting.Programs) != 0 {
		t.Fatalf("waiting = %+v, want none", waiting.Programs)
	}
}

func TestAWaitThatBeganBeforeAskingIsAnsweredAtOnce(t *testing.T) {
	registry, _, process := waitingShell(t)
	before := registry.WaitingProgramsAfter(t.Context(), "")

	process.feed(permissionWait)
	testwait.Until(t, func() bool { return len(registry.WaitingProgramsAfter(t.Context(), "").Programs) == 1 })
	if waiting := registry.WaitingProgramsAfter(t.Context(), before.Revision); len(waiting.Programs) != 1 {
		t.Fatalf("waiting = %+v, want the wait that began since", waiting.Programs)
	}
}

func TestAskingForWaitingProgramsStopsWithTheContextAndSaysNothingChanged(t *testing.T) {
	registry, _, _ := waitingShell(t)
	ctx, stop := context.WithCancel(t.Context())
	now := registry.WaitingProgramsAfter(ctx, "")

	answered := afterNow(ctx, registry)
	stop()
	if waiting := <-answered; waiting.Revision != now.Revision {
		t.Fatalf("revision = %q, want %q", waiting.Revision, now.Revision)
	}
}

func TestAnEngineStartedAgainDoesNotAnswerAsTheOneBefore(t *testing.T) {
	first, _, _ := waitingShell(t)
	second, _, _ := waitingShell(t)

	if first.WaitingProgramsAfter(t.Context(), "").Revision == second.WaitingProgramsAfter(t.Context(), "").Revision {
		t.Fatal("two engines gave the same revision")
	}
}

func TestClosingAWaitingSessionEndsItsWaitAndUndoingTheCloseBringsItBack(t *testing.T) {
	registry, session, process := waitingShell(t)
	process.feed(permissionWait)
	testwait.Until(t, func() bool { return len(registry.WaitingProgramsAfter(t.Context(), "").Programs) == 1 })

	closed := afterNow(t.Context(), registry)
	if err := registry.CloseWithUndo(session.ID()); err != nil {
		t.Fatal(err)
	}
	if waiting := <-closed; len(waiting.Programs) != 0 {
		t.Fatalf("waiting = %+v, want none while the session is closed", waiting.Programs)
	}

	undone := afterNow(t.Context(), registry)
	if err := registry.UndoClose(session.ID()); err != nil {
		t.Fatal(err)
	}
	if waiting := <-undone; len(waiting.Programs) != 1 {
		t.Fatalf("waiting = %+v, want the wait of the session that came back", waiting.Programs)
	}
}
