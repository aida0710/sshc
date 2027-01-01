package httpserver

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/labstack/echo/v5"

	"sshc/internal/api"
	"sshc/internal/snippets"
)

// 上限超過はユーザーの操作で起きる拒否なので、文書の破損や保存の失敗と同じ
// 500 にせず、上限ごとの code で返す。
func TestSnippetLimitsAreAnsweredAsConflictsDistinctFromACorruptDocument(t *testing.T) {
	tests := []struct {
		err        error
		wantStatus int
		wantCode   string
	}{
		{err: snippets.ErrTooManySnippets, wantStatus: http.StatusConflict, wantCode: "snippet_limit"},
		{err: fmt.Errorf("save: %w", snippets.ErrTooManyStartupBindings), wantStatus: http.StatusConflict, wantCode: "startup_snippet_limit"},
		{err: snippets.ErrInvalidDocument, wantStatus: http.StatusInternalServerError, wantCode: "snippet_failed"},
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
