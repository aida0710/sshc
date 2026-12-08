package httpserver

import (
	"encoding/json"
	"net/http"
	"testing"

	"sshc/internal/api"
	"sshc/internal/terminal"
)

func TestMutingAndMarkingASessionShowInTheSessionList(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	id, _ := fixture.openShell(t)
	path := "/api/v1/terminal/sessions/" + id + "/notifications"

	listed := decodeOneSession(t, fixture.put(t, path, `{"muted":true,"unread":true}`))
	if session := listed.Sessions[0]; session.Muted == nil || !*session.Muted || session.MarkedUnread == nil || !*session.MarkedUnread {
		t.Fatalf("session = %+v, want muted and marked unread", session)
	}
	// 送らなかった項目は変えない。
	listed = decodeOneSession(t, fixture.put(t, path, `{"unread":false}`))
	if session := listed.Sessions[0]; session.Muted == nil || !*session.Muted || session.MarkedUnread != nil {
		t.Fatalf("session = %+v, want still muted and no longer marked", session)
	}
}

func TestANotificationsRequestThatChangesNothingIsRefused(t *testing.T) {
	fixture := newTerminalFixture(t, terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	id, _ := fixture.openShell(t)

	for _, refused := range []string{`{}`, `{"muted":"yes"}`, `{"silent":true}`} {
		response, body := fixture.do(t, http.MethodPut, "/api/v1/terminal/sessions/"+id+"/notifications", refused)
		if response.StatusCode != http.StatusBadRequest {
			t.Errorf("%s = %d, want 400: %s", refused, response.StatusCode, body)
		}
	}
	response, _ := fixture.do(t, http.MethodPut, "/api/v1/terminal/sessions/absent/notifications", `{"muted":true}`)
	if response.StatusCode != http.StatusNotFound {
		t.Errorf("an unknown session = %d, want 404", response.StatusCode)
	}
}

// put は、要求が通ったことを確かめて、答えの本文を返す。
func (f *terminalFixture) put(t *testing.T, path, request string) string {
	t.Helper()
	response, body := f.do(t, http.MethodPut, path, request)
	if response.StatusCode != http.StatusOK {
		t.Fatalf("%s = %d: %s", request, response.StatusCode, body)
	}
	return body
}

func decodeOneSession(t *testing.T, body string) api.TerminalSessionList {
	t.Helper()
	var listed api.TerminalSessionList
	if err := json.Unmarshal([]byte(body), &listed); err != nil {
		t.Fatal(err)
	}
	if len(listed.Sessions) != 1 {
		t.Fatalf("sessions = %+v, want one", listed.Sessions)
	}
	return listed
}
