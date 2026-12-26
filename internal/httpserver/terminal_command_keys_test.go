package httpserver

import (
	"encoding/json"
	"net/http"
	"slices"
	"testing"

	"sshc/internal/terminal"
)

func TestPressedKeysReachTheSessionOnceAfterTheyWereChecked(t *testing.T) {
	engine, credentials, registry, process, _ := newTerminalCommandServer(t)
	keys := []string{"Escape", "Ctrl+C", "ArrowUp", "y"}
	targets := []terminalCommandTargetRequest{{TargetId: "cli", SessionId: registry.Sessions()[0].ID}}
	response := sendKeyRequest(t, engine, credentials, http.MethodPost, "/api/v1/terminal/commands/preview",
		mustMarshal(t, terminalCommandPreviewRequest{Keys: &keys, Inputs: map[string]string{}, Targets: targets}), "")
	var preview terminalCommandPreviewResponse
	if err := json.Unmarshal(response.Body.Bytes(), &preview); err != nil || response.Code != http.StatusOK {
		t.Fatalf("preview = %d: %s (%v)", response.Code, response.Body.String(), err)
	}
	if preview.Targets[0].Command != "Escape Ctrl+C ArrowUp y" {
		t.Fatalf("preview shows %q", preview.Targets[0].Command)
	}

	changed := []string{"Enter"}
	for _, step := range []struct {
		keys []string
		code int
		sent string
	}{
		{changed, http.StatusConflict, ""},
		{keys, http.StatusOK, "\x1b\x03\x1b[Ay"},
		{keys, http.StatusForbidden, "\x1b\x03\x1b[Ay"},
	} {
		dispatched := sendKeyRequest(t, engine, credentials, http.MethodPost, "/api/v1/terminal/commands",
			mustMarshal(t, terminalCommandDispatchRequest{
				Keys: &step.keys, Inputs: map[string]string{}, Targets: targets, Evidence: preview.Evidence,
			}), preview.ActionToken)
		if dispatched.Code != step.code || process.keystrokes() != step.sent {
			t.Fatalf("dispatch of %v = %d, sent %q; want %d and %q", step.keys, dispatched.Code, process.keystrokes(), step.code, step.sent)
		}
	}
}

func TestKeysAreRefusedWhenUnknownOrMixedWithACommand(t *testing.T) {
	engine, credentials, registry, process, _ := newTerminalCommandServer(t)
	targets := []terminalCommandTargetRequest{{TargetId: "cli", SessionId: registry.Sessions()[0].ID}}
	keys, unknown, none := []string{"Enter"}, []string{"Enter", "Esc"}, []string{}
	tooMany, submit := slices.Repeat(keys, terminal.MaxKeys+1), true
	for name, request := range map[string]terminalCommandPreviewRequest{
		"an unknown key":  {Keys: &unknown},
		"no key":          {Keys: &none},
		"too many keys":   {Keys: &tooMany},
		"with a command":  {Keys: &keys, Command: stringPointer("pwd")},
		"with submit":     {Keys: &keys, Submit: &submit},
		"with a snippet":  {Keys: &keys, SnippetId: stringPointer("a1b2c3")},
		"with a variable": {Keys: &keys, Inputs: map[string]string{"name": "value"}},
	} {
		request.Targets = targets
		if request.Inputs == nil {
			request.Inputs = map[string]string{}
		}
		response := sendKeyRequest(t, engine, credentials, http.MethodPost, "/api/v1/terminal/commands/preview", mustMarshal(t, request), "")
		if response.Code != http.StatusBadRequest || problemCode(t, response.Body.Bytes()) != "invalid_terminal_keys" {
			t.Errorf("%s = %d: %s", name, response.Code, response.Body.String())
		}
	}
	if got := process.keystrokes(); got != "" {
		t.Fatalf("refused keys wrote %q", got)
	}
}
