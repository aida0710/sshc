package main

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"sshc/internal/api"
	"sshc/internal/snippets"
)

const snippetTestToken = "0123456789012345678901234567890123456789012"

// engineWithSnippets は、2つのセッションと、deploy・shared（2つ）・login のスニペットを持つ engine である。
func engineWithSnippets() scriptedTerminalEngine {
	engine := terminalsInTwoWorkspaces()
	engine.answers = map[string]any{
		"GET /api/v1/snippets": map[string]any{
			"snippets": []snippets.Snippet{
				{ID: "s1", Name: "deploy", Variables: []snippets.Variable{{Name: "branch", Type: snippets.VariableString, Required: true}}},
				{ID: "s2", Name: "shared", Variables: []snippets.Variable{}},
				{ID: "s3", Name: "shared", Variables: []snippets.Variable{}},
				{ID: "s4", Name: "login", Variables: []snippets.Variable{{Name: "password", Type: snippets.VariableSecret, Required: true}}},
			},
			"startup": []snippets.StartupAssignment{{Alias: "r100", SnippetID: "s1"}},
		},
		"POST /api/v1/terminal/commands/preview": api.TerminalCommandPreview{
			SnippetId: "s1", Evidence: strings.Repeat("a", 64), ActionToken: snippetTestToken,
			Targets: []api.TerminalCommandPreviewTarget{{TargetId: "cli", SessionId: terminalTestID}},
		},
		"POST /api/v1/terminal/commands": api.TerminalCommandDispatchResponse{Results: []api.TerminalCommandResult{{
			TargetId: "cli", SessionId: terminalTestID, Status: api.TerminalCommandResultStatusDelivered,
		}}},
	}
	return engine
}

func TestSendingASnippetByNameSendsItsIDAndTheValuesOfItsVariables(t *testing.T) {
	run := engineWithSnippets().run(t, "terminal", "send", "self", "--snippet", "deploy", "branch=a=b", "--no-enter")
	if run.code != 0 || len(run.changes) != 2 {
		t.Fatalf("code = %d, stderr = %q, sent %q", run.code, run.stderr, run.changes)
	}
	var dispatched api.TerminalCommandDispatchRequest
	body := strings.TrimPrefix(run.changes[1], http.MethodPost+" /api/v1/terminal/commands ")
	if err := json.Unmarshal([]byte(body), &dispatched); err != nil {
		t.Fatalf("%v: %q", err, run.changes[1])
	}
	if dispatched.SnippetId == nil || *dispatched.SnippetId != "s1" || dispatched.Command != nil ||
		dispatched.Inputs["branch"] != "a=b" || dispatched.Submit == nil || *dispatched.Submit {
		t.Fatalf("dispatched %s", body)
	}
}

func TestASnippetThatCannotBeSentFromACommandIsRefusedBeforeAnythingIsSent(t *testing.T) {
	for arguments, kind := range map[string]string{
		"missing":              "snippet_not_found",
		"shared":               "snippet_ambiguous",
		"login":                "snippet_secret_variable",
		"login password=value": "snippet_secret_variable",
	} {
		run := engineWithSnippets().run(t, append([]string{"terminal", "send", "self", "--json", "--snippet"}, strings.Fields(arguments)...)...)
		if run.code == 0 || len(run.changes) != 0 || !strings.Contains(run.stdout, `"`+kind+`"`) {
			t.Errorf("%s: code = %d, stdout = %q, sent %q; want %s", arguments, run.code, run.stdout, run.changes, kind)
		}
	}
}

func TestTheSnippetListNamesTheVariablesEachSnippetTakes(t *testing.T) {
	run := engineWithSnippets().run(t, "terminal", "snippets")
	if want := "s1  deploy  branch\ns2  shared  -\n"; run.code != 0 || !strings.HasPrefix(run.stdout, want) {
		t.Fatalf("code = %d, stdout = %q", run.code, run.stdout)
	}
}

func TestAVariableTheEngineRefusesIsNamedWithTheReason(t *testing.T) {
	for reason, want := range map[snippets.RefusalReason]string{
		snippets.ReasonVariableMissing:    "needs a value for branch",
		snippets.ReasonVariableUnknown:    "has no variable branch",
		snippets.ReasonVariableNotInteger: "branch takes a whole number",
	} {
		engine := engineWithSnippets()
		field, word := snippets.InputFieldPrefix+"branch", string(reason)
		engine.answers["POST /api/v1/terminal/commands/preview"] = api.Problem{
			Code: "invalid_terminal_command", Message: "request rejected", Field: &field, Reason: &word,
		}
		run := engine.run(t, "terminal", "send", "self", "--snippet", "deploy")
		if run.code == 0 || !strings.Contains(run.stderr, want) {
			t.Errorf("%s: code = %d, stderr = %q; want %q", reason, run.code, run.stderr, want)
		}
	}
}
