package httpserver

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"

	"sshc/internal/api"
	"sshc/internal/terminal"
)

func decodeSessionList(t *testing.T, body string) api.TerminalSessionList {
	t.Helper()
	var list api.TerminalSessionList
	if err := json.Unmarshal([]byte(body), &list); err != nil {
		t.Fatalf("list %s: %v", body, err)
	}
	return list
}

func TestClosingFromTheScreenListsTheSessionAsClosedUntilItIsBroughtBack(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	id, _ := fixture.openShell(t)

	response, body := fixture.do(t, http.MethodPost, "/api/v1/terminal/sessions/"+id+"/close", "")
	if response.StatusCode != http.StatusOK {
		t.Fatalf("close = %d: %s", response.StatusCode, body)
	}
	closed := decodeSessionList(t, body)
	if len(closed.Sessions) != 0 || closed.Closed == nil || len(*closed.Closed) != 1 {
		t.Fatalf("after the close: %s", body)
	}
	if entry := (*closed.Closed)[0]; entry.Id != id || entry.UndoSeconds != int(terminal.DefaultUndoCloseTime.Seconds()) {
		t.Fatalf("closed entry = %+v", entry)
	}

	response, body = fixture.do(t, http.MethodPost, "/api/v1/terminal/sessions/"+id+"/undo-close", "")
	if response.StatusCode != http.StatusOK {
		t.Fatalf("undo = %d: %s", response.StatusCode, body)
	}
	back := decodeSessionList(t, body)
	if len(back.Sessions) != 1 || back.Sessions[0].Id != id || back.Closed != nil {
		t.Fatalf("after the undo: %s", body)
	}

	response, body = fixture.do(t, http.MethodPost, "/api/v1/terminal/sessions/"+id+"/undo-close", "")
	if response.StatusCode != http.StatusNotFound || !strings.Contains(body, "terminal_close_not_undoable") {
		t.Fatalf("a second undo = %d: %s", response.StatusCode, body)
	}
}

func TestClosingFromTheScreenWithUndoTurnedOffStopsAtOnce(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	fixture.registry.UndoCloseTime = func() time.Duration { return 0 }
	id, _ := fixture.openShell(t)

	response, body := fixture.do(t, http.MethodPost, "/api/v1/terminal/sessions/"+id+"/close", "")
	if response.StatusCode != http.StatusOK {
		t.Fatalf("close = %d: %s", response.StatusCode, body)
	}
	if list := decodeSessionList(t, body); len(list.Sessions) != 0 || list.Closed != nil {
		t.Fatalf("after the close: %s", body)
	}
	response, _ = fixture.do(t, http.MethodPost, "/api/v1/terminal/sessions/"+id+"/undo-close", "")
	if response.StatusCode != http.StatusNotFound {
		t.Fatalf("undo with undo off = %d, want 404", response.StatusCode)
	}
}
