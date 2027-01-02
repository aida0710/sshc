package httpserver

import (
	"net/http"
	"os"
	"path/filepath"
	"testing"

	"sshc/internal/application"
)

// writeUnincluded は、どの Include からも読まれない設定ファイルを、無いフォルダごと置く。
func (h *testHarness) writeUnincluded(t *testing.T, path, contents string) {
	t.Helper()
	absolute := filepath.Join(h.root, filepath.FromSlash(path))
	if err := os.MkdirAll(filepath.Dir(absolute), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(absolute, []byte(contents), 0o600); err != nil {
		t.Fatal(err)
	}
}

func (h *testHarness) entryContents(t *testing.T) string {
	t.Helper()
	contents, err := os.ReadFile(filepath.Join(h.root, "config"))
	if err != nil {
		t.Fatal(err)
	}
	return string(contents)
}

func TestIncludeへの追加はプレビューで差分を見せ保存でIncludeの行を書く(t *testing.T) {
	harness := newConfigHarness(t)
	harness.writeUnincluded(t, "draft.conf", "Host dunlin\n\tHostName 192.0.2.6\n")
	request := map[string]string{"kind": "include_add", "path": "draft.conf"}

	previewed := harness.call(t, http.MethodPost, "/api/v1/config/preview", request, true, true)
	if previewed.Code != http.StatusOK {
		t.Fatalf("preview = %d, body %s", previewed.Code, previewed.Body.String())
	}
	preview := decodeAs[application.SavePreview](t, previewed.Body.String())
	if len(preview.Diffs) != 1 || preview.Diffs[0].Path != "config" {
		t.Errorf("preview diffs = %#v, want only config", preview.Diffs)
	}
	if got := harness.entryContents(t); got != handlerConfig {
		t.Errorf("the preview wrote %q", got)
	}

	saved := harness.call(t, http.MethodPost, "/api/v1/config/save", request, true, true)
	if saved.Code != http.StatusOK {
		t.Fatalf("save = %d, body %s", saved.Code, saved.Body.String())
	}
	if got, want := harness.entryContents(t), "Include draft.conf\n"+handlerConfig; got != want {
		t.Errorf("config = %q, want %q", got, want)
	}
}

func TestIncludeに追加できないファイルは理由の分かるcodeで断る(t *testing.T) {
	harness := newConfigHarness(t)
	harness.writeUnincluded(t, "50%.conf", "Host dunlin\n")
	harness.writeUnincluded(t, "connections/old/mirage.conf", "Host mirage\n")
	harness.writeUnincluded(t, "broken.conf", "Host dunlin\n\tHostName \"192.0.2.6\n")

	for _, testCase := range []struct {
		path   string
		status int
		code   string
	}{
		{"absent.conf", http.StatusConflict, "unincluded_file_not_found"},
		{"config", http.StatusConflict, "unincluded_file_not_found"},
		{"50%.conf", http.StatusUnprocessableEntity, "include_path_not_literal"},
		{"connections/old/mirage.conf", http.StatusUnprocessableEntity, "include_path_in_connections"},
		{"broken.conf", http.StatusUnprocessableEntity, "config_syntax_error"},
		{"../outside.conf", http.StatusBadRequest, "invalid_request"},
	} {
		response := harness.call(t, http.MethodPost, "/api/v1/config/preview",
			application.EditRequest{Kind: application.EditIncludeAdd, Path: testCase.path}, true, true)
		problem := decodeAs[problemPayload](t, response.Body.String())
		if response.Code != testCase.status || problem.Code != testCase.code {
			t.Errorf("%s = %d %s, want %d %s", testCase.path, response.Code, problem.Code, testCase.status, testCase.code)
		}
	}
}
