package main

import (
	"testing"

	"sshc/internal/api"
)

func TestTerminalWaitingShowsWhatEachProgramWaitsFor(t *testing.T) {
	kind, app, message := api.TerminalProgramStatusKind("permission"), "Claude Code", "Bash(make test)"
	engine := scriptedTerminalEngine{answers: map[string]any{
		"GET /api/v1/terminal/waiting-programs": api.TerminalWaitingPrograms{Revision: "1", Programs: []api.TerminalWaitingProgram{{
			SessionId: terminalTestID, SessionTitle: "deploy",
			Status: api.TerminalProgramStatus{State: "blocked", Kind: &kind, App: &app, Message: &message, Version: 1},
		}}},
	}}
	run := engine.run(t, "terminal", "waiting")
	if want := terminalTestID + "  blocked/permission  Claude Code  Bash(make test)  deploy\n"; run.code != 0 || run.stdout != want {
		t.Fatalf("code = %d, stdout = %q, want %q", run.code, run.stdout, want)
	}
}
