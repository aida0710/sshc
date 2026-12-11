package httpserver

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/labstack/echo/v5"

	"sshc/internal/claudecode"
	"sshc/internal/terminal"
	"sshc/internal/testwait"
)

// conversationOfPelican は、テストの Claude Code が続けている会話の番号である。
const conversationOfPelican = "0f0e0d0c-1111-2222-3333-444455556666"

// claudeCodePTY は、前面で Claude Code が会話 conversationOfPelican を続けているシェルである。
type claudeCodePTY struct {
	*scriptedPTY
}

func (p claudeCodePTY) ForegroundClaudeCode(context.Context) (claudecode.Foreground, error) {
	return claudecode.Foreground{Resumption: claudecode.Resumption{Conversation: conversationOfPelican}}, nil
}

func TestTheConversationIDIsAnsweredOnceClaudeCodeReportsAndRefusedBeforeThat(t *testing.T) {
	process := claudeCodePTY{scriptedPTY: newScriptedPTY()}
	registry := &terminal.Registry{}
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindShell,
		Open: func(context.Context, terminal.Size) (terminal.Process, error) { return process, nil },
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { registry.BeginShutdown(); _ = registry.Wait() })
	engine := echo.New()
	registerTerminalRoutes(engine, TerminalHandlers{Registry: registry})
	answered := func(path string) (int, string) {
		response := httptest.NewRecorder()
		engine.ServeHTTP(response, httptest.NewRequest(http.MethodGet, path, nil))
		return response.Code, strings.TrimSpace(response.Body.String())
	}
	path := "/api/v1/terminal/sessions/" + session.ID() + "/conversation/id"

	if code, body := answered(path); code != http.StatusConflict || !strings.Contains(body, "terminal_conversation_unavailable") {
		t.Fatalf("before Claude Code reports = %d: %s, want 409 terminal_conversation_unavailable", code, body)
	}

	process.feed("\x1b]7501;state=idle:app=claude-code\x1b\\")
	testwait.Until(t, func() bool {
		code, _ := answered(path)
		return code == http.StatusOK
	})
	if _, body := answered(path); body != `{"id":"`+conversationOfPelican+`"}` {
		t.Fatalf("conversation id = %s", body)
	}

	if code, _ := answered("/api/v1/terminal/sessions/mirage/conversation/id"); code != http.StatusNotFound {
		t.Fatalf("a session that is not there = %d, want 404", code)
	}
}
