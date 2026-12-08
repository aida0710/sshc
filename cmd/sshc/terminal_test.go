package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"sshc/internal/api"
	"sshc/internal/httpserver"
)

const terminalTestID = "0123456789abcdef0123456789abcdef"

func testTerminalEngine(t *testing.T, handler http.Handler) *engineAPI {
	t.Helper()
	server := engineTestServer(handler)
	t.Cleanup(server.Close)
	return &engineAPI{
		origin: server.URL, cookie: http.Cookie{Name: "session", Value: "test"}, csrf: "csrf",
		client: server.Client(),
	}
}

func terminalTestSession(state string) api.TerminalSession {
	return api.TerminalSession{
		Id: terminalTestID, Kind: api.TerminalSessionKind("shell"), Title: "zsh",
		State: api.TerminalSessionState(state), StartedAt: "2026-08-30T00:00:00Z",
	}
}

func TestTerminalReadUsesTheResolvedIDAndBoundedCursor(t *testing.T) {
	engine := testTerminalEngine(t, http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		response.Header().Set("Content-Type", "application/json")
		switch request.URL.Path {
		case "/api/v1/terminal/sessions":
			_ = json.NewEncoder(response).Encode(api.TerminalSessionList{Sessions: []api.TerminalSession{terminalTestSession("connected")}})
		case "/api/v1/terminal/sessions/" + terminalTestID + "/control":
			if request.URL.Query().Get("cursor") != "41" || request.URL.Query().Get("limit") != "1024" {
				t.Errorf("query = %q", request.URL.RawQuery)
			}
			_ = json.NewEncoder(response).Encode(map[string]any{
				"session": terminalTestSession("connected"), "generation": 3, "state": "connected",
				"cursor": map[string]any{"requested": 41, "start": 41, "next": 46, "end": 46, "truncated": false},
				"output": "hello",
			})
		default:
			http.NotFound(response, request)
		}
	}))
	result, err := executeTerminal(context.Background(), engine, terminalInvocation{
		Action: terminalRead, Selector: terminalTestID[:8], Cursor: 41, Limit: 1024,
	})
	if err != nil {
		t.Fatal(err)
	}
	control := result.(terminalControlWire)
	if control.Output != "hello" || control.Generation != 3 || control.Cursor.Next != 46 {
		t.Fatalf("control = %#v", control)
	}
}

func TestTerminalSendUsesPreviewEvidenceAndOneTimeAction(t *testing.T) {
	var previews, dispatches atomic.Int32
	engine := testTerminalEngine(t, http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		response.Header().Set("Content-Type", "application/json")
		switch request.URL.Path {
		case "/api/v1/terminal/sessions":
			_ = json.NewEncoder(response).Encode(api.TerminalSessionList{Sessions: []api.TerminalSession{terminalTestSession("connected")}})
		case "/api/v1/terminal/commands/preview":
			previews.Add(1)
			var body api.TerminalCommandPreviewRequest
			if err := json.NewDecoder(request.Body).Decode(&body); err != nil || body.Command == nil || *body.Command != "uptime" || body.Submit == nil || !*body.Submit {
				t.Errorf("preview body = %#v, %v", body, err)
			}
			_ = json.NewEncoder(response).Encode(api.TerminalCommandPreview{
				Evidence: "generation-bound-evidence", ActionToken: "one-time-action", ActionExpiresAt: "later",
				Targets: []api.TerminalCommandPreviewTarget{{TargetId: "cli", SessionId: terminalTestID, Title: "zsh"}},
			})
		case "/api/v1/terminal/commands":
			dispatches.Add(1)
			if request.Header.Get(httpserver.ActionHeader) != "one-time-action" {
				t.Errorf("action header = %q", request.Header.Get(httpserver.ActionHeader))
			}
			var body api.TerminalCommandDispatchRequest
			if err := json.NewDecoder(request.Body).Decode(&body); err != nil || body.Evidence != "generation-bound-evidence" {
				t.Errorf("dispatch body = %#v, %v", body, err)
			}
			_ = json.NewEncoder(response).Encode(api.TerminalCommandDispatchResponse{Results: []api.TerminalCommandResult{{
				TargetId: "cli", SessionId: terminalTestID, Title: "zsh", Status: api.TerminalCommandResultStatusDelivered,
			}}})
		default:
			http.NotFound(response, request)
		}
	}))
	result, err := executeTerminal(context.Background(), engine, terminalInvocation{
		Action: terminalSend, Selector: terminalTestID, Text: "uptime", Submit: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	if result.(api.TerminalCommandResult).Status != api.TerminalCommandResultStatusDelivered || previews.Load() != 1 || dispatches.Load() != 1 {
		t.Fatalf("result = %#v, previews=%d dispatches=%d", result, previews.Load(), dispatches.Load())
	}
}

// CLI の改名も画面と同じ PUT /title を通る。入口が2つあると、直すときに両方を
// 見ることになり、エラーの分類もずれる。
func TestTerminalRenamePinsTheTitleThroughTheTitleRoute(t *testing.T) {
	var pinned atomic.Int32
	engine := testTerminalEngine(t, http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		response.Header().Set("Content-Type", "application/json")
		switch request.URL.Path {
		case "/api/v1/terminal/sessions":
			_ = json.NewEncoder(response).Encode(api.TerminalSessionList{Sessions: []api.TerminalSession{terminalTestSession("connected")}})
		case "/api/v1/terminal/sessions/" + terminalTestID + "/title":
			var body api.SetTerminalSessionTitleRequest
			if err := json.NewDecoder(request.Body).Decode(&body); err != nil || request.Method != http.MethodPut || body.Title == nil || *body.Title != "deploy" {
				t.Errorf("%s title body = %#v, %v", request.Method, body, err)
			}
			pinned.Add(1)
			renamed := terminalTestSession("connected")
			renamed.Title = "deploy"
			_ = json.NewEncoder(response).Encode(api.TerminalSessionList{Sessions: []api.TerminalSession{renamed}})
		default:
			t.Errorf("unexpected %s %s", request.Method, request.URL.Path)
			http.NotFound(response, request)
		}
	}))
	result, err := executeTerminal(context.Background(), engine, terminalInvocation{
		Action: terminalRename, Selector: terminalTestID[:8], Title: "deploy",
	})
	if err != nil {
		t.Fatal(err)
	}
	if session := result.(api.TerminalSession); session.Title != "deploy" || pinned.Load() != 1 {
		t.Fatalf("result = %#v, title requests = %d", result, pinned.Load())
	}
}

// mute と unread は、画面の行のメニューと同じ PUT /notifications を通り、それぞれ自分の項目だけを送る。もう一方を
// 送ると、エージェントがミュートしただけで、ユーザーが付けた未読の印まで消えてしまう。
func TestTerminalMuteAndUnreadSendOnlyTheirOwnSetting(t *testing.T) {
	for _, test := range []struct {
		name   string
		called terminalInvocation
		want   string
	}{
		{"mute", terminalInvocation{Action: terminalMute}, `{"muted":true}`},
		{"unmute", terminalInvocation{Action: terminalMute, TurnOff: true}, `{"muted":false}`},
		{"mark unread", terminalInvocation{Action: terminalUnread}, `{"unread":true}`},
		{"mark read", terminalInvocation{Action: terminalUnread, TurnOff: true}, `{"unread":false}`},
	} {
		t.Run(test.name, func(t *testing.T) {
			var sent atomic.Value
			engine := testTerminalEngine(t, http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
				response.Header().Set("Content-Type", "application/json")
				switch request.URL.Path {
				case "/api/v1/terminal/sessions":
					_ = json.NewEncoder(response).Encode(api.TerminalSessionList{Sessions: []api.TerminalSession{terminalTestSession("connected")}})
				case "/api/v1/terminal/sessions/" + terminalTestID + "/notifications":
					body, _ := io.ReadAll(request.Body)
					if request.Method != http.MethodPut {
						t.Errorf("method = %s, want PUT", request.Method)
					}
					sent.Store(strings.TrimSpace(string(body)))
					_ = json.NewEncoder(response).Encode(api.TerminalSessionList{Sessions: []api.TerminalSession{terminalTestSession("connected")}})
				default:
					t.Errorf("unexpected %s %s", request.Method, request.URL.Path)
					http.NotFound(response, request)
				}
			}))
			called := test.called
			called.Selector = terminalTestID[:8]
			if _, err := executeTerminal(context.Background(), engine, called); err != nil {
				t.Fatal(err)
			}
			if got, _ := sent.Load().(string); got != test.want {
				t.Fatalf("body = %s, want %s", got, test.want)
			}
		})
	}
}

// --auto は、画面の「Use automatic name」と同じく title を null で送って固定を外す。
// title のキーを省くと engine は invalid_request で断るので、null がキーごと載ることまで
// 確かめる。--json の結果は名前を付けたときと同じ形で、固定が外れたことが titlePinned に出る。
func TestTerminalRenameAutoSendsANullTitleAndReportsTheUnpinnedSessionAsJSON(t *testing.T) {
	harness, server, stateDir := newSyncCommandHarness(t, func(response http.ResponseWriter, request *http.Request) {
		response.Header().Set("Content-Type", "application/json")
		session := terminalTestSession("connected")
		switch request.URL.Path {
		case "/api/v1/terminal/sessions":
			session.Title = "deploy"
			session.Presentation = &api.TerminalPresentation{DisplayTitle: "deploy", TitleSource: "user", TitlePinned: true}
		case "/api/v1/terminal/sessions/" + terminalTestID + "/title":
			session.Presentation = &api.TerminalPresentation{DisplayTitle: "zsh", TitleSource: "fallback", TitlePinned: false}
		default:
			t.Errorf("unexpected %s %s", request.Method, request.URL.Path)
			http.NotFound(response, request)
			return
		}
		_ = json.NewEncoder(response).Encode(api.TerminalSessionList{Sessions: []api.TerminalSession{session}})
	})
	defer server.Close()
	called, err := parseInvocation([]string{"sshc", "terminal", "rename", terminalTestID[:8], "--auto", "--json"})
	if err != nil {
		t.Fatal(err)
	}

	var stdout, stderr strings.Builder
	code := runTerminal(context.Background(), *called.Terminal, commandEnvironment{
		stateDir: stateDir, client: server.Client(), stdout: &stdout, stderr: &stderr,
	})

	if code != 0 || stderr.Len() != 0 {
		t.Fatalf("code = %d, stderr = %q", code, stderr.String())
	}
	if methods := strings.Join(harness.methods, ","); methods != "GET,PUT" || len(harness.bodies) != 2 {
		t.Fatalf("requests = %v %v", harness.methods, harness.paths)
	}
	if body := strings.TrimSpace(string(harness.bodies[1])); body != `{"title":null}` {
		t.Fatalf("title body = %s; want {\"title\":null}", body)
	}
	var envelope struct {
		Success bool `json:"success"`
		Result  struct {
			ID           string         `json:"id"`
			Title        string         `json:"title"`
			Presentation map[string]any `json:"presentation"`
		} `json:"result"`
	}
	if err := json.Unmarshal([]byte(stdout.String()), &envelope); err != nil {
		t.Fatalf("stdout = %q: %v", stdout.String(), err)
	}
	pinned, reported := envelope.Result.Presentation["titlePinned"]
	if !envelope.Success || envelope.Result.ID != terminalTestID || envelope.Result.Title != "zsh" ||
		!reported || pinned != false {
		t.Fatalf("stdout = %s", stdout.String())
	}
}

func TestTerminalWaitPollsOnlyExplicitLifecycleState(t *testing.T) {
	var reads atomic.Int32
	engine := testTerminalEngine(t, http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		response.Header().Set("Content-Type", "application/json")
		switch request.URL.Path {
		case "/api/v1/terminal/sessions":
			_ = json.NewEncoder(response).Encode(api.TerminalSessionList{Sessions: []api.TerminalSession{terminalTestSession("connected")}})
		case "/api/v1/terminal/sessions/" + terminalTestID + "/control":
			state := "connecting"
			if reads.Add(1) >= 2 {
				state = "connected"
			}
			_ = json.NewEncoder(response).Encode(map[string]any{
				"session": terminalTestSession("connected"), "generation": 1, "state": state,
				"cursor": map[string]any{"requested": 0, "start": 0, "next": 0, "end": 0, "truncated": false}, "output": "",
			})
		default:
			http.NotFound(response, request)
		}
	}))
	result, err := executeTerminal(context.Background(), engine, terminalInvocation{
		Action: terminalWait, Selector: terminalTestID, WaitFor: "connected", Timeout: time.Second,
	})
	if err != nil {
		t.Fatal(err)
	}
	if result.(terminalControlWire).State != "connected" || reads.Load() != 2 {
		t.Fatalf("result = %#v, reads=%d", result, reads.Load())
	}
}

func TestTerminalSelectorRejectsAmbiguousPrefixes(t *testing.T) {
	sessions := []api.TerminalSession{{Id: "01234567aaaaaaaa"}, {Id: "01234567bbbbbbbb"}}
	if _, err := resolveTerminalSession(sessions, "01234567"); !errors.Is(err, errTerminalSelectorAmbiguous) {
		t.Fatalf("resolve = %v", err)
	}
}

func TestTerminalControlCursorRequiresConsistentTruncationEvidence(t *testing.T) {
	const requested = 7
	tests := []struct {
		name  string
		reply terminalControlCursor
		want  bool
	}{
		{name: "exact range", reply: terminalControlCursor{Requested: requested, Start: 7, Next: 11, End: 11}, want: true},
		{name: "retained range", reply: terminalControlCursor{Requested: requested, Start: 9, Next: 11, End: 13, Truncated: true}, want: true},
		{name: "false truncation claim", reply: terminalControlCursor{Requested: requested, Start: 7, Next: 11, End: 11, Truncated: true}},
		{name: "unreported truncation", reply: terminalControlCursor{Requested: requested, Start: 9, Next: 11, End: 11}},
		{name: "past transcript end", reply: terminalControlCursor{Requested: requested, Start: 7, Next: 12, End: 11}},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if got := test.reply.validFor(requested, 64); got != test.want {
				t.Fatalf("validFor() = %v, want %v", got, test.want)
			}
		})
	}
}
