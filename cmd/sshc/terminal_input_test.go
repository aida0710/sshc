package main

import (
	"slices"
	"strings"
	"testing"

	"sshc/internal/api"
)

func TestTerminalPressSendsTheKeysThatWereChecked(t *testing.T) {
	engine := terminalsInTwoWorkspaces()
	target := api.TerminalCommandPreviewTarget{TargetId: "cli", SessionId: terminalTestID}
	engine.answers = map[string]any{
		"POST /api/v1/terminal/commands/preview": api.TerminalCommandPreview{
			Evidence: "checked", ActionToken: "one-time-action", Targets: []api.TerminalCommandPreviewTarget{target},
		},
		"POST /api/v1/terminal/commands": api.TerminalCommandDispatchResponse{Results: []api.TerminalCommandResult{
			{TargetId: "cli", SessionId: terminalTestID, Status: api.TerminalCommandResultStatusDelivered},
		}},
	}
	run := engine.run(t, "terminal", "press", "self", "Escape", "-", "Ctrl+C")
	keys := `"inputs":{},"keys":["Escape","-","Ctrl+C"],"targets":[{"sessionId":"` + terminalTestID + `","targetId":"cli"}]`
	want := []string{
		`POST /api/v1/terminal/commands/preview {` + keys + `}`,
		`POST /api/v1/terminal/commands {"evidence":"checked",` + keys + `}`,
	}
	if run.code != 0 || !slices.Equal(run.changes, want) {
		t.Fatalf("code = %d, stderr = %q\nsent %v\nwant %v", run.code, run.stderr, run.changes, want)
	}
}

func TestTerminalPressRefusesKeysItDoesNotKnow(t *testing.T) {
	for _, keys := range []string{"", "Esc", "Enter yes", strings.Repeat("Enter ", 65)} {
		arguments := append([]string{"sshc", "terminal", "press", "01234567"}, strings.Fields(keys)...)
		if called, err := parseInvocation(arguments); err == nil {
			t.Errorf("press %q was accepted as %v", keys, called.Terminal.Keys)
		}
	}
}
