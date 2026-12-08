package httpserver

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/labstack/echo/v5"

	"sshc/internal/terminal"
	"sshc/internal/testwait"
)

func TestProgramStatusReachesSessionListWithOnlyWhatTheProgramSaid(t *testing.T) {
	process := newScriptedPTY()
	registry := &terminal.Registry{}
	_, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindShell,
		Open: func(context.Context, terminal.Size) (terminal.Process, error) { return process, nil },
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { registry.BeginShutdown(); _ = registry.Wait() })
	engine := echo.New()
	registerTerminalRoutes(engine, TerminalHandlers{Registry: registry})
	listedStatus := func() json.RawMessage {
		response := httptest.NewRecorder()
		engine.ServeHTTP(response, httptest.NewRequest(http.MethodGet, "/api/v1/terminal/sessions", nil))
		var listed struct {
			Sessions []struct {
				ProgramStatus json.RawMessage `json:"programStatus"`
			}
		}
		if err := json.Unmarshal(response.Body.Bytes(), &listed); err != nil || len(listed.Sessions) != 1 {
			t.Fatalf("list = %d: %s", response.Code, response.Body)
		}
		return withoutChangedAt(t, listed.Sessions[0].ProgramStatus)
	}

	// "Overwrite config.toml?" in base64.
	process.feed("\x1b]7501;state=blocked:kind=question:app=make:msg=T3ZlcndyaXRlIGNvbmZpZy50b21sPw==\x1b\\")
	want := `{"app":"make","kind":"question","message":"Overwrite config.toml?","state":"blocked","version":1}`
	testwait.Until(t, func() bool { return string(listedStatus()) == want })

	process.feed("\x1b]7501;state=working\x1b\\")
	testwait.Until(t, func() bool { return string(listedStatus()) == `{"state":"working","version":2}` })

	process.feed("\x1b]7501;state=clear\x1b\\")
	testwait.Until(t, func() bool { return len(listedStatus()) == 0 })
}

func TestProgramStatusesAnswerEveryRecordOfTheSessionWithTheChildren(t *testing.T) {
	process := newScriptedPTY()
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
		return response.Code, response.Body.String()
	}
	path := "/api/v1/terminal/sessions/" + session.ID() + "/program-statuses"

	// "Explore" in base64.
	process.feed("\x1b]7501;state=working:app=claude:id=main\x1b\\\x1b]7501;state=blocked:kind=permission:id=main/explore:msg=RXhwbG9yZQ==\x1b\\")
	testwait.Until(t, func() bool {
		_, body := answered(path)
		return len(body) > 0 && json.Valid([]byte(body)) && countRecords(t, body) == 2
	})
	code, body := answered(path)
	var listed struct {
		Records []struct {
			ID     string          `json:"id"`
			Status json.RawMessage `json:"status"`
		} `json:"records"`
	}
	if err := json.Unmarshal([]byte(body), &listed); err != nil || code != http.StatusOK {
		t.Fatalf("program statuses = %d: %s", code, body)
	}
	if listed.Records[0].ID != "main" || listed.Records[1].ID != "main/explore" {
		t.Fatalf("records = %s, want main and then main/explore", body)
	}
	want := `{"app":"claude","kind":"permission","message":"Explore","state":"blocked","version":2}`
	if child := withoutChangedAt(t, listed.Records[1].Status); string(child) != want {
		t.Fatalf("main/explore = %s, want %s", child, want)
	}

	if code, _ := answered("/api/v1/terminal/sessions/mirage/program-statuses"); code != http.StatusNotFound {
		t.Fatalf("a session that is not there = %d, want 404", code)
	}
}

func countRecords(t *testing.T, body string) int {
	t.Helper()
	var listed struct {
		Records []json.RawMessage `json:"records"`
	}
	if err := json.Unmarshal([]byte(body), &listed); err != nil {
		t.Fatalf("program statuses %s: %v", body, err)
	}
	return len(listed.Records)
}

// withoutChangedAt は、状態が変わった時刻が付いていることを確かめてから、それを除いた記録を返す。時刻はテストを
// 動かした時刻なので、ほかの項目と並べて比べられない。
func withoutChangedAt(t *testing.T, status json.RawMessage) json.RawMessage {
	t.Helper()
	if len(status) == 0 {
		return status
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(status, &fields); err != nil {
		t.Fatalf("program status %s: %v", status, err)
	}
	var changedAt time.Time
	if err := json.Unmarshal(fields["changedAt"], &changedAt); err != nil || changedAt.IsZero() {
		t.Fatalf("program status %s has no time its state changed", status)
	}
	delete(fields, "changedAt")
	rest, err := json.Marshal(fields)
	if err != nil {
		t.Fatal(err)
	}
	return rest
}
