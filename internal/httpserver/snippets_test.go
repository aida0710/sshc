package httpserver

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/labstack/echo/v5"

	"sshc/internal/api"
	"sshc/internal/application"
	"sshc/internal/session"
	"sshc/internal/snippets"
	"sshc/internal/sshclient"
)

// 上限超過と、中断した変更が残る保存先は、ユーザーの操作で直せる拒否なので、文書の
// 破損や保存の失敗と同じ 500 にせず、理由ごとの code で返す。
func TestSnippetRefusalsAUserCanResolveAreDistinctFromACorruptDocument(t *testing.T) {
	tests := []struct {
		err        error
		wantStatus int
		wantCode   string
	}{
		{err: snippets.ErrTooManySnippets, wantStatus: http.StatusConflict, wantCode: "snippet_limit"},
		{err: fmt.Errorf("save: %w", snippets.ErrTooManyStartupBindings), wantStatus: http.StatusConflict, wantCode: "startup_snippet_limit"},
		{err: snippets.ErrInvalidDocument, wantStatus: http.StatusInternalServerError, wantCode: "snippet_failed"},
		{err: application.ErrPendingTransaction, wantStatus: http.StatusConflict, wantCode: "workspace_pending_transaction"},
		{err: application.ErrFileTooLarge, wantStatus: http.StatusUnprocessableEntity, wantCode: "file_too_large"},
	}
	for _, test := range tests {
		t.Run(test.wantCode, func(t *testing.T) {
			engine := echo.New()
			engine.GET("/", func(c *echo.Context) error { return snippetProblem(c, test.err) })
			recorder := httptest.NewRecorder()
			engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/", nil))

			if recorder.Code != test.wantStatus {
				t.Fatalf("status = %d, want %d: %s", recorder.Code, test.wantStatus, recorder.Body.String())
			}
			if code := problemCode(t, recorder.Body.Bytes()); code != test.wantCode {
				t.Fatalf("code = %q, want %q", code, test.wantCode)
			}
		})
	}
}

// 画面は、変数の名前と、自動実行の割り当ての接続先を、この応答から読む。
func TestARefusedSnippetAnswersWithTheReasonAndItsPlace(t *testing.T) {
	refused := &snippets.Refusal{Reason: snippets.ReasonVariableMissing, Variable: "lines", StartupAlias: "r100"}
	engine := echo.New()
	engine.GET("/", func(c *echo.Context) error {
		return problemWith(c, http.StatusBadRequest, snippetRefusal("invalid_snippet", refused))
	})
	recorder := httptest.NewRecorder()
	engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/", nil))

	var answered api.Problem
	if err := json.Unmarshal(recorder.Body.Bytes(), &answered); err != nil {
		t.Fatal(err)
	}
	if answered.Code != "invalid_snippet" || answered.Reason == nil || *answered.Reason != "variable_missing" ||
		answered.Field == nil || *answered.Field != "inputs.lines" || answered.Detail == nil || *answered.Detail != "r100" {
		t.Fatalf("answered %s", recorder.Body.String())
	}
}

// snippetServer は、スニペットの API だけを持つエンジンである。
type snippetServer struct {
	engine      *echo.Echo
	credentials session.Credentials
	service     *snippets.Service
}

func newSnippetServer(t *testing.T, resolve snippets.ResolveFunc) snippetServer {
	t.Helper()
	manager, bootstrap, err := session.NewManager(bytes.NewReader(bytes.Repeat([]byte{0x4d}, 8192)))
	if err != nil {
		t.Fatal(err)
	}
	credentials, _, err := manager.BootstrapForSession(bootstrap, "")
	if err != nil {
		t.Fatal(err)
	}
	service := snippets.NewService(snippets.Options{Repository: &commandRepository{}, Resolve: resolve})
	engine := echo.New()
	engine.Use((Security{
		ExpectedHost: keyTestHost, ExpectedOrigin: "http://" + keyTestHost,
		Sessions: manager, WatchLock: neverLocked,
	}).Middleware)
	registerSnippetRoutes(engine, SnippetHandlers{
		Service: service, Actions: ActionHandlers{Sessions: manager}, BaseContext: t.Context(),
	})
	return snippetServer{engine: engine, credentials: credentials, service: service}
}

func TestASnippetChangedAfterItsPreviewIsRefusedAsChanged(t *testing.T) {
	server := newSnippetServer(t, func(alias string) (snippets.Resolution, error) {
		return snippets.Resolution{
			Target: snippets.Target{Alias: alias, HostName: alias + ".example", User: "deploy", Port: "22"},
			Run: func(context.Context, string) (snippets.CommandOutput, error) {
				t.Error("変わったスニペットを実行した")
				return snippets.CommandOutput{}, nil
			},
		}, nil
	})
	created, err := server.service.Create(snippets.Draft{Name: "Uptime", Command: "uptime"})
	if err != nil {
		t.Fatal(err)
	}
	request := snippets.PreviewRequest{SnippetID: created.ID, Aliases: []string{"r100"}, Inputs: map[string]string{}}
	previewed := sendKeyRequest(t, server.engine, server.credentials, http.MethodPost, "/api/v1/snippets/preview", mustMarshal(t, request), "")
	if previewed.Code != http.StatusOK {
		t.Fatalf("preview = %d: %s", previewed.Code, previewed.Body.String())
	}
	var preview snippetPreviewResponse
	if err := json.Unmarshal(previewed.Body.Bytes(), &preview); err != nil {
		t.Fatal(err)
	}
	if _, err := server.service.Update(created.ID, snippets.Draft{Name: "Uptime", Command: "uptime -p"}); err != nil {
		t.Fatal(err)
	}

	execute := snippets.ExecuteRequest{PreviewRequest: request, Evidence: preview.Evidence, Concurrency: 1}
	refused := sendKeyRequest(t, server.engine, server.credentials, http.MethodPost, "/api/v1/snippets/jobs", mustMarshal(t, execute), preview.ActionToken)
	if refused.Code != http.StatusConflict || problemCode(t, refused.Body.Bytes()) != "snippet_preview_changed" {
		t.Fatalf("run = %d: %s", refused.Code, refused.Body.String())
	}
}

func TestATargetThatCannotBeResolvedIsNamedWithoutItsSettings(t *testing.T) {
	tests := []struct {
		name     string
		failure  error
		wantCode string
	}{
		{
			name: "設定を解決できない", wantCode: "alias_unresolvable",
			failure: &application.ErrUnresolvable{Alias: "pelican", Details: []string{"Match exec /opt/private/check"}},
		},
		{name: "HostName が無い", failure: sshclient.ErrNoHostName, wantCode: "alias_unresolvable"},
		{name: "踏み台が深すぎる", failure: sshclient.ErrJumpDepth, wantCode: "jump_depth_exceeded"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			server := newSnippetServer(t, func(alias string) (snippets.Resolution, error) {
				if alias == "pelican" {
					return snippets.Resolution{}, test.failure
				}
				return snippets.Resolution{Target: snippets.Target{Alias: alias, HostName: alias + ".example"}}, nil
			})
			created, err := server.service.Create(snippets.Draft{Name: "Uptime", Command: "uptime"})
			if err != nil {
				t.Fatal(err)
			}
			preview := snippets.PreviewRequest{SnippetID: created.ID, Aliases: []string{"r100", "pelican"}, Inputs: map[string]string{}}
			startup := startupSnippetRequest{SnippetID: created.ID, Inputs: map[string]string{}}
			for _, refused := range []*httptest.ResponseRecorder{
				sendKeyRequest(t, server.engine, server.credentials, http.MethodPost, "/api/v1/snippets/preview", mustMarshal(t, preview), ""),
				sendKeyRequest(t, server.engine, server.credentials, http.MethodPut, "/api/v1/snippets/startup/pelican", mustMarshal(t, startup), ""),
			} {
				var answered api.Problem
				if err := json.Unmarshal(refused.Body.Bytes(), &answered); err != nil {
					t.Fatal(err)
				}
				if refused.Code != http.StatusConflict || answered.Code != test.wantCode || answered.Detail == nil || *answered.Detail != "pelican" {
					t.Fatalf("answered %d: %s", refused.Code, refused.Body.String())
				}
			}
		})
	}
}
