package httpserver

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"sshc/internal/application"
)

const newFileSave = "/api/v1/config/save?newFile=true"

func newFileBody(path string) application.EditRequest {
	return application.EditRequest{Kind: application.EditFileRaw, Path: path, Raw: "# created by sshc\n"}
}

func Test新しいファイルを作れない理由をパスの直し方ごとに分けて返す(t *testing.T) {
	harness := newConfigHarness(t)
	if err := os.WriteFile(filepath.Join(harness.root, "empty.conf"), nil, 0o600); err != nil {
		t.Fatal(err)
	}

	for name, test := range map[string]struct {
		path, code, reason string
	}{
		"同じ名前のファイルがある":   {path: "config", code: "destination_exists"},
		"同じ名前の空のファイルがある": {path: "empty.conf", code: "destination_exists"},
		"外を指す":             {path: "../outside.conf", code: "invalid_request", reason: "path_invalid"},
		"名前の無い区切りがある":      {path: "conf.d//30-lab.conf", code: "invalid_request", reason: "path_invalid"},
		"名前が300文字":         {path: strings.Repeat("a", 300), code: "invalid_request", reason: "path_too_long"},
		"パス全体が長い":          {path: strings.Repeat("a/", 300) + "a", code: "invalid_request", reason: "path_too_long"},
		"設定ではないファイルの名前である": {path: "known_hosts", code: "path_not_editable", reason: "path_not_configuration"},
		"途中がファイルである":       {path: "config/30-lab.conf", code: "path_not_editable", reason: "path_parent_not_directory"},
	} {
		t.Run(name, func(t *testing.T) {
			response := harness.call(t, http.MethodPost, newFileSave, newFileBody(test.path), true, true)

			var refused struct{ Code, Reason string }
			if err := json.Unmarshal(response.Body.Bytes(), &refused); err != nil {
				t.Fatal(err)
			}
			if refused.Code != test.code || refused.Reason != test.reason {
				t.Errorf("response = %d %s %q, want %s %q", response.Code, refused.Code, refused.Reason, test.code, test.reason)
			}
		})
	}
}

func Test入力例のとおりのパスはフォルダが無くても作れる(t *testing.T) {
	harness := newConfigHarness(t)

	response := harness.call(t, http.MethodPost, newFileSave, newFileBody("lab.d/30-lab.conf"), true, true)

	if response.Code != http.StatusOK {
		t.Fatalf("response = %d, body %s", response.Code, response.Body.String())
	}
	if _, err := os.Stat(filepath.Join(harness.root, "lab.d", "30-lab.conf")); err != nil {
		t.Error(err)
	}
}

func Test新しいファイルとして保存できるのはファイル全体の書き込みだけである(t *testing.T) {
	harness := newConfigHarness(t)

	for _, target := range []string{newFileSave, "/api/v1/config/save?newFile=maybe"} {
		response := harness.call(t, http.MethodPost, target, application.EditRequest{
			Kind: application.EditDirectoryCreate, Path: "lab.d",
		}, true, true)

		if response.Code != http.StatusBadRequest {
			t.Errorf("%s = %d, body %s", target, response.Code, response.Body.String())
		}
	}
}
