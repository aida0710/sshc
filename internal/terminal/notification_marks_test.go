package terminal_test

import (
	"testing"

	"sshc/internal/terminal"
	"sshc/internal/testwait"
)

func TestMutingASessionTakesBackItsWaitAndUnmutingTellsItAgain(t *testing.T) {
	session, process, log := openWatchedShell(t)

	process.feed("\x1b]7501;state=blocked:kind=permission\x1b\\")
	log.waitForCount(t, 1)
	session.SetMuted(true)
	if changes := log.waitForCount(t, 2); changes[1].Status != nil {
		t.Fatalf("changes = %+v, want muting to take the wait back", changes)
	}
	// 状態の印は、ミュートしても残る。
	if programStatusOf(session) != terminal.ProgramStatusBlocked || !session.View().Muted {
		t.Fatalf("view = %+v, want a muted session that still shows the wait", session.View())
	}
	session.SetMuted(false)
	if changes := log.waitForCount(t, 3); changes[2].Status == nil {
		t.Fatalf("changes = %+v, want unmuting to tell the wait again", changes)
	}
}

func TestAMutedSessionThatStartsWaitingIsNotHeard(t *testing.T) {
	session, process, log := openWatchedShell(t)

	session.SetMuted(true)
	process.feed("\x1b]7501;state=blocked:kind=permission\x1b\\")
	testwait.Until(t, func() bool { return programStatusOf(session) == terminal.ProgramStatusBlocked })
	if heard := log.heard(); len(heard) != 0 {
		t.Fatalf("heard %+v, want nothing from a muted session", heard)
	}
}

func TestAMarkedUnreadSessionShowsTheMarkUntilItIsCleared(t *testing.T) {
	registry, _ := newRegistry(terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	session := openShell(t, registry)

	if err := registry.SetMarkedUnread(session.ID(), true); err != nil || !session.View().MarkedUnread {
		t.Fatalf("SetMarkedUnread = %v, view = %+v, want the mark", err, session.View())
	}
	if err := registry.SetMarkedUnread(session.ID(), false); err != nil || session.View().MarkedUnread {
		t.Fatalf("SetMarkedUnread = %v, view = %+v, want no mark", err, session.View())
	}
	if err := registry.SetMuted("missing", true); err != terminal.ErrNotFound {
		t.Fatalf("SetMuted on a missing session = %v, want ErrNotFound", err)
	}
}

func TestAMutedSessionStaysMutedWhenItIsReopened(t *testing.T) {
	registry, _ := newRegistry(terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	session := openShell(t, registry)

	session.SetMuted(true)
	if reopenings := registry.Reopenings(); len(reopenings) != 1 || !reopenings[0].Muted {
		t.Fatalf("reopenings = %+v, want the session muted", reopenings)
	}
}
