package app

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"strings"
	"testing"

	"sshc/internal/terminal"
	"sshc/internal/terminalrestore"
)

// endedProcess は、開いた直後に info で終わるプロセスである。
type endedProcess struct{ info terminal.ExitInfo }

func (endedProcess) Read([]byte) (int, error)        { return 0, errors.New("closed") }
func (endedProcess) Write(b []byte) (int, error)     { return len(b), nil }
func (endedProcess) Resize(terminal.Size) error      { return nil }
func (endedProcess) Hangup() error                   { return nil }
func (process endedProcess) Wait() terminal.ExitInfo { return process.info }
func (endedProcess) Close() error                    { return nil }
func (endedProcess) ForceClose() error               { return nil }

// open は、process で spec を開き、終わるまで待つ。
func (process endedProcess) open(t *testing.T, terminals *terminal.Registry, spec terminal.Spec) *terminal.Session {
	t.Helper()
	spec.Open = func(context.Context, terminal.Size) (terminal.Process, error) { return process, nil }
	session, err := terminals.Open(context.Background(), spec)
	if err != nil {
		t.Fatal(err)
	}
	<-session.Done()
	return session
}

func TestTheEngineLogSaysHowATerminalEndedWithoutWhatItWasDoing(t *testing.T) {
	var log bytes.Buffer
	dependencies := testDependencies(t)
	dependencies.Logger = slog.New(slog.NewTextHandler(&log, nil))
	built, err := build(dependencies, "test")
	if err != nil {
		t.Fatal(err)
	}
	killed := endedProcess{info: terminal.ExitInfo{Code: 137, Signal: "killed", Notice: "the raw reason from the other side"}}
	session := killed.open(t, built.terminals, terminal.Spec{Kind: terminal.KindShell, Title: "quarterly-report"})

	written := log.String()
	want := `msg="terminal ended" session=` + session.ID() + ` kind=shell endedBy=itself exitCode=137 signal=killed`
	if !strings.Contains(written, want) {
		t.Errorf("log = %s\nwant a line with %s", written, want)
	}
	for _, private := range []string{"quarterly-report", "raw reason"} {
		if strings.Contains(written, private) {
			t.Errorf("the log holds %q: %s", private, written)
		}
	}
}

func TestTheEngineLogSaysWhyItStopsAndHowManyTerminalsEnd(t *testing.T) {
	var log bytes.Buffer
	logger := slog.New(slog.NewTextHandler(&log, nil))
	terminals := &terminal.Registry{}
	endedProcess{}.open(t, terminals, terminal.Spec{Kind: terminal.KindSSH, Alias: "pelican"})
	stuck := newStuckProcess()
	if _, err := terminals.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "dunlin",
		Open: func(context.Context, terminal.Size) (terminal.Process, error) { return stuck, nil },
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = stuck.ForceClose() })

	logStopping(logger, context.Background(), terminals)
	signalled, stop := context.WithCancelCause(context.Background())
	stop(errors.New("terminated"))
	logStopping(logger, signalled, terminals)

	for _, want := range []string{`msg="engine stopping" reason=requested terminals=1`, `msg="engine stopping" reason=terminated terminals=1`} {
		if !strings.Contains(log.String(), want) {
			t.Errorf("log = %s\nwant a line with %s", log.String(), want)
		}
	}
}

func TestTheEngineLogSaysHowManyTerminalsCanBeReopened(t *testing.T) {
	var log bytes.Buffer
	dependencies := testDependencies(t)
	previous, err := build(dependencies, "test")
	if err != nil {
		t.Fatal(err)
	}
	if err := previous.restore.Save([]terminalrestore.Session{{Kind: terminal.KindSSH, Alias: "pelican", Workspace: "default"}}); err != nil {
		t.Fatal(err)
	}
	dependencies.Logger = slog.New(slog.NewTextHandler(&log, nil))
	dependencies.Random = testDependencies(t).Random
	next, err := build(dependencies, "test")
	if err != nil {
		t.Fatal(err)
	}
	next.continueFromPreviousEngine(dependencies)
	if want := `msg="terminals of the previous engine can be reopened" terminals=1`; !strings.Contains(log.String(), want) {
		t.Fatalf("log = %s\nwant a line with %s", log.String(), want)
	}
}
