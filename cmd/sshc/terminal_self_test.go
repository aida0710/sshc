package main

import (
	"context"
	"encoding/json"
	"net/http"
	"slices"
	"strings"
	"testing"

	"sshc/internal/api"
	"sshc/internal/terminal"
)

func lookupIn(variables map[string]string) func(string) (string, bool) {
	return func(name string) (string, bool) {
		value, found := variables[name]
		return value, found
	}
}

// runTerminalInShell は、variables の環境で sshc terminal rename self を実行し、終了コードと、要求のメソッド、
// 出力を返す。エンジンは listed のセッションだけを持つ。
func runTerminalInShell(t *testing.T, variables map[string]string, listed api.TerminalSession) (int, []string, string) {
	t.Helper()
	harness, server, stateDir := newSyncCommandHarness(t, func(response http.ResponseWriter, _ *http.Request) {
		response.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(response).Encode(api.TerminalSessionList{Sessions: []api.TerminalSession{listed}})
	})
	defer server.Close()
	called, err := parseInvocation([]string{"sshc", "terminal", "rename", "self", "deploy", "--json"})
	if err != nil {
		t.Fatal(err)
	}
	var stdout, stderr strings.Builder
	code := runTerminal(context.Background(), *called.Terminal, commandEnvironment{
		stateDir: stateDir, client: server.Client(), stdout: &stdout, stderr: &stderr, lookup: lookupIn(variables),
	})
	return code, harness.methods, stdout.String() + stderr.String()
}

func TestTerminalSelfPointsAtTheSessionTheCommandRunsIn(t *testing.T) {
	code, methods, output := runTerminalInShell(t,
		map[string]string{terminal.SessionIDVariable: terminalTestID}, terminalTestSession("connected"))
	if code != 0 || !slices.Contains(methods, http.MethodPut) || !strings.Contains(output, terminalTestID) {
		t.Fatalf("code = %d, methods = %v, output = %s", code, methods, output)
	}
}

func TestTerminalSelfChangesNothingWhenTheSessionIsUnknown(t *testing.T) {
	other := terminalTestSession("connected")
	other.Id = "fedcba9876543210fedcba9876543210"
	for name, test := range map[string]struct {
		variables map[string]string
		listed    api.TerminalSession
	}{
		"outside sshc":              {nil, terminalTestSession("connected")},
		"a prefix instead of an ID": {map[string]string{terminal.SessionIDVariable: terminalTestID[:8]}, terminalTestSession("connected")},
		"inside tmux":               {map[string]string{terminal.SessionIDVariable: terminalTestID, "TMUX": "/tmp/tmux-1000/default,1,0"}, terminalTestSession("connected")},
		"inside screen":             {map[string]string{terminal.SessionIDVariable: terminalTestID, "STY": "1.pts-1.r100"}, terminalTestSession("connected")},
		"a session that is gone":    {map[string]string{terminal.SessionIDVariable: terminalTestID}, other},
	} {
		t.Run(name, func(t *testing.T) {
			code, methods, output := runTerminalInShell(t, test.variables, test.listed)
			if code != exitFailure || !strings.Contains(output, `"kind":"terminal_self_unknown"`) {
				t.Errorf("code = %d, output = %s", code, output)
			}
			if slices.Contains(methods, http.MethodPut) {
				t.Errorf("a title was changed: %v", methods)
			}
		})
	}
}
