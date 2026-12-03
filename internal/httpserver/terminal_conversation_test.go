package httpserver

import (
	"net/http"
	"strings"
	"testing"

	"sshc/internal/terminal"
)

func TestTerminalConversationSaysWhenTheSessionCannotAnswer(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 1, Scrollback: 64})
	id, _ := fixture.openShell(t)

	// 台本どおりに動くこの Process は、前面のプログラムを答えられる PTY ではない。
	response, body := fixture.do(t, http.MethodGet, "/api/v1/terminal/sessions/"+id+"/conversation", "")
	if response.StatusCode != http.StatusConflict || !strings.Contains(body, "terminal_conversation_unavailable") {
		t.Fatalf("conversation = %d: %s", response.StatusCode, body)
	}
	response, body = fixture.do(t, http.MethodGet, "/api/v1/terminal/sessions/missing/conversation", "")
	if response.StatusCode != http.StatusNotFound || !strings.Contains(body, "terminal_session_not_found") {
		t.Fatalf("missing session conversation = %d: %s", response.StatusCode, body)
	}
}
