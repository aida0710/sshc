package app

import (
	"bytes"
	"context"
	"log/slog"
	"os"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"sshc/internal/terminal"
	"sshc/internal/terminalrestore"
	"sshc/internal/terminalworkspace"
)

// keptProcess は、止めるまで動き続ける、手放せるシェルの代わりである。
type keptProcess struct {
	stopped chan struct{}
	once    sync.Once
	readErr error
	hungUp  bool
}

func newKeptProcess() *keptProcess { return &keptProcess{stopped: make(chan struct{})} }

func (p *keptProcess) stop(readErr error) {
	p.once.Do(func() { p.readErr = readErr; close(p.stopped) })
}
func (p *keptProcess) Read([]byte) (int, error)                 { <-p.stopped; return 0, p.readErr }
func (p *keptProcess) Write(b []byte) (int, error)              { return len(b), nil }
func (p *keptProcess) Resize(terminal.Size) error               { return nil }
func (p *keptProcess) Hangup() error                            { p.hungUp = true; p.stop(os.ErrClosed); return nil }
func (p *keptProcess) Wait() terminal.ExitInfo                  { <-p.stopped; return terminal.ExitInfo{} }
func (p *keptProcess) Close() error                             { return nil }
func (p *keptProcess) ForceClose() error                        { return p.Hangup() }
func (p *keptProcess) StopReading() error                       { p.stop(os.ErrDeadlineExceeded); return nil }
func (p *keptProcess) BorrowTerminal(func(uintptr) error) error { return nil }

// fakeHandover は、systemd に預ける代わりに、頼まれたことを覚える。
type fakeHandover struct {
	mutex          sync.Mutex
	adoptable      []terminal.AdoptableShell
	restarting     bool
	forgotten      []string
	recorded       []terminal.KeptShell
	leftoversEnded bool
}

func (h *fakeHandover) Keep(string, terminal.HandoverProcess) error { return nil }
func (h *fakeHandover) Forget(id string) {
	h.mutex.Lock()
	defer h.mutex.Unlock()
	h.forgotten = append(h.forgotten, id)
}
func (h *fakeHandover) Adoptable() []terminal.AdoptableShell { return h.adoptable }
func (h *fakeHandover) IsRestarting() bool                   { return h.restarting }
func (h *fakeHandover) EndLeftovers()                        { h.leftoversEnded = true }
func (h *fakeHandover) Record(shells []terminal.KeptShell) error {
	h.recorded = shells
	return nil
}

func openLocalShell(t *testing.T, terminals *terminal.Registry, process terminal.Process) *terminal.Session {
	t.Helper()
	session, err := terminals.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindShell, Title: "sh", Workspace: terminalworkspace.DefaultID,
		Open: func(context.Context, terminal.Size) (terminal.Process, error) { return process, nil },
	})
	if err != nil {
		t.Fatal(err)
	}
	return session
}

func TestARestartingEngineHandsItsShellsOverAndAStoppingOneEndsThem(t *testing.T) {
	for _, test := range []struct {
		name                  string
		signalled, restarting bool
		handsOver             bool
	}{
		{name: "起動し直すためのシグナル", signalled: true, restarting: true, handsOver: true},
		{name: "止めるためのシグナル", signalled: true},
		// sshc stop は API で頼む。同時に起動し直す仕事があっても、頼まれたとおりに止まる。
		{name: "API からの停止", restarting: true},
	} {
		t.Run(test.name, func(t *testing.T) {
			handover := &fakeHandover{restarting: test.restarting}
			dependencies := testDependencies(t)
			dependencies.ShellHandover = handover
			dependencies.ShutdownTimeout = time.Hour
			built, err := build(dependencies, "test")
			if err != nil {
				t.Fatal(err)
			}
			go func() { _ = built.server.Serve() }()
			process := newKeptProcess()
			session := openLocalShell(t, built.terminals, process)

			built.handsShellsOver = handsShellsOver(handover, test.signalled)
			if err := built.unwind(dependencies); err != nil {
				t.Fatal(err)
			}
			if process.hungUp == test.handsOver {
				t.Errorf("the shell was hung up = %v", process.hungUp)
			}
			recorded := len(handover.recorded) == 1 && handover.recorded[0].ID == session.ID() && handover.recorded[0].Output != nil
			if recorded != test.handsOver {
				t.Errorf("recorded shells = %+v", handover.recorded)
			}
			if handover.leftoversEnded == test.handsOver {
				t.Errorf("the processes left in the service were ended = %v", handover.leftoversEnded)
			}
			if forgotten := slices.Contains(handover.forgotten, session.ID()); forgotten == test.handsOver {
				t.Errorf("the shell was taken back = %v", forgotten)
			}
		})
	}
}

func TestShellsOfThePreviousEngineAreListedAndNotOfferedForReopening(t *testing.T) {
	var log bytes.Buffer
	dependencies := testDependencies(t)
	dependencies.Logger = slog.New(slog.NewTextHandler(&log, nil))
	previous, err := build(dependencies, "test")
	if err != nil {
		t.Fatal(err)
	}
	shell := terminalrestore.Session{Kind: terminal.KindShell, Workspace: terminalworkspace.DefaultID}
	overSSH := terminalrestore.Session{Kind: terminal.KindSSH, Alias: "pelican", Workspace: terminalworkspace.DefaultID}
	// 前のエンジンは、渡すシェルも、引き継げなかったときのために記録している。
	if err := previous.restore.Save([]terminalrestore.Session{shell, overSSH}); err != nil {
		t.Fatal(err)
	}

	dependencies.Random = testDependencies(t).Random
	dependencies.ShellHandover = &fakeHandover{adoptable: []terminal.AdoptableShell{{
		Kept:    terminal.KeptShell{ID: "kept", Title: "sh", Workspace: "deleted-since", Size: terminal.DefaultSize(), Output: &terminal.KeptOutput{}},
		Process: newKeptProcess(),
	}}}
	next, err := build(dependencies, "test")
	if err != nil {
		t.Fatal(err)
	}
	next.continueFromPreviousEngine(dependencies)

	views := next.terminals.Sessions()
	if len(views) != 1 || views[0].ID != "kept" || views[0].Workspace != terminalworkspace.DefaultID {
		t.Fatalf("sessions = %+v, want the kept shell in the default workspace", views)
	}
	if offer := next.restore.Offer(); !slices.Equal(offer, []terminalrestore.Session{overSSH}) {
		t.Fatalf("offer = %+v, want only the session over SSH", offer)
	}
	if want := `msg="terminals of the previous engine can be reopened" terminals=1`; !strings.Contains(log.String(), want) {
		t.Fatalf("log = %s\nwant %s", log.String(), want)
	}
	next.terminals.ForceClose()
}
