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

// heardEvents は、Registry が知らせた出来事を、起きた順に持つ。
type heardEvents struct {
	mutex  sync.Mutex
	events []terminal.SessionEvent
}

func (h *heardEvents) hear(event terminal.SessionEvent) {
	h.mutex.Lock()
	defer h.mutex.Unlock()
	h.events = append(h.events, event)
}

func (h *heardEvents) all() []terminal.SessionEvent {
	h.mutex.Lock()
	defer h.mutex.Unlock()
	return slices.Clone(h.events)
}

// expect は、sessionID の出来事が want と同じになるまで待つ。want には身元を書かなくてよい。
func (h *heardEvents) expect(t *testing.T, session *terminal.Session, want ...terminal.SessionEvent) {
	t.Helper()
	view := session.View()
	for index := range want {
		want[index].SessionID, want[index].SessionKind, want[index].Alias = view.ID, view.Kind, view.Alias
	}
	if !testwait.Reached(func() bool { return slices.Equal(h.all(), want) }) {
		t.Fatalf("events = %+v\nwant %+v", h.all(), want)
	}
}

func listeningRegistry() (*terminal.Registry, *fakeStarter, *heardEvents) {
	registry, starter := newRegistry(terminal.Limits{MaxSessions: 4, Scrollback: 1 << 10})
	heard := &heardEvents{}
	registry.SessionChanged = heard.hear
	return registry, starter, heard
}

func TestAShellKilledBySomethingElseIsReportedWithItsSignal(t *testing.T) {
	registry, starter, heard := listeningRegistry()
	session := openShell(t, registry)
	starter.last().exit(terminal.ExitInfo{Code: 137, Signal: "killed"})
	heard.expect(t, session,
		terminal.SessionEvent{Kind: terminal.SessionOpened},
		terminal.SessionEvent{Kind: terminal.SessionEnded, EndedBy: terminal.SessionEndedByItself, ExitCode: 137, Signal: "killed"},
	)
}

func TestASessionTheUserClosedIsReportedAsEndedByTheUser(t *testing.T) {
	registry, _, heard := listeningRegistry()
	session := openShell(t, registry)
	if err := registry.Close(session.ID()); err != nil {
		t.Fatal(err)
	}
	<-session.Done()
	events := heard.all()
	if last := events[len(events)-1]; last.Kind != terminal.SessionEnded || last.EndedBy != terminal.SessionEndedByUser {
		t.Fatalf("last event = %+v", last)
	}
}

func TestSessionsThatEndBecauseTheEngineStopsSaySo(t *testing.T) {
	registry, _, heard := listeningRegistry()
	openShell(t, registry)
	registry.BeginShutdown()
	registry.ForceClose()
	if err := registry.Wait(); err != nil {
		t.Fatal(err)
	}
	// Wait が戻ったときには、もう知らせてある。engine は、このあとログを閉じて終わる。
	events := heard.all()
	if last := events[len(events)-1]; last.Kind != terminal.SessionEnded || last.EndedBy != terminal.SessionEndedByEngine {
		t.Fatalf("last event = %+v", last)
	}
}

func TestALostConnectionIsReportedBeforeTheOneThatReplacesIt(t *testing.T) {
	registry, _, heard := listeningRegistry()
	registry.ReconnectDelay = func(int) time.Duration { return 0 }
	dialer := &readyOpenSpy{}
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "pelican", Title: "pelican",
		Open: dialer.open,
	})
	if err != nil {
		t.Fatal(err)
	}
	opened := terminal.SessionEvent{Kind: terminal.SessionOpened}
	connected := terminal.SessionEvent{Kind: terminal.SessionConnected}
	lost := terminal.SessionEvent{Kind: terminal.SessionConnectionLost}
	heard.expect(t, session, opened)
	dialer.at(0).finishOpen(nil)
	heard.expect(t, session, opened, connected)
	dialer.at(0).exit(transportLost)
	heard.expect(t, session, opened, connected, lost)
	testwait.Until(t, func() bool { return dialer.count() == 2 })
	dialer.at(1).finishOpen(nil)
	heard.expect(t, session, opened, connected, lost, connected)
	dialer.at(1).exit(terminal.ExitInfo{Code: 0})
	heard.expect(t, session, opened, connected, lost, connected,
		terminal.SessionEvent{Kind: terminal.SessionEnded, EndedBy: terminal.SessionEndedByItself})
}

func TestAConnectionThatNeverWorkedIsReportedWithItsProblemCode(t *testing.T) {
	registry, _, heard := listeningRegistry()
	dialer := &readyOpenSpy{}
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "pelican", Title: "pelican",
		Open:           dialer.open,
		ReconnectError: func(error) (bool, string) { return false, "host_not_found" },
	})
	if err != nil {
		t.Fatal(err)
	}
	dialer.at(0).finishOpen(errors.New("dial tcp: lookup pelican.example: no such host"))
	dialer.at(0).exit(transportLost)
	heard.expect(t, session,
		terminal.SessionEvent{Kind: terminal.SessionOpened},
		terminal.SessionEvent{Kind: terminal.SessionEnded, EndedBy: terminal.SessionEndedByItself, Problem: "host_not_found", ExitCode: transportLost.Code},
	)
}
