package acceptance_test

import (
	"encoding/json"
	"net/http"
	"path/filepath"
	"testing"

	"sshc/internal/api"
)

// 接続名を変える要求を、製品と同じ配線のサーバーへ送る。リモートセッションの一覧は、設定とは別のファイルを別の部品が
// 読むので、片方だけが新しい名前になると、一覧の項目が設定に無い接続先を指す。
func TestRenamingAConnectionCarriesItsRemoteSessionToTheNewName(t *testing.T) {
	f := newFixture(t)
	mustWrite(t, filepath.Join(f.root, "sshc", "remote-engines.json"), []byte(
		`{"schemaVersion":1,"engines":["dunlin","bastion"],"ports":{"bastion":61000},"screenPresets":{"bastion":"phone"}}`), 0o600)

	saved := f.do(http.MethodPost, "/api/v1/config/save", mustJSON(t, map[string]any{
		"kind": "rename", "path": "config", "base": string(f.read("config")), "alias": "bastion", "newAlias": "mirage",
	}))
	if body := readBody(t, saved); saved.StatusCode != http.StatusOK {
		t.Fatalf("rename = %d %s", saved.StatusCode, body)
	}

	var listed api.RemoteEngineList
	if err := json.Unmarshal([]byte(readBody(t, f.do(http.MethodGet, "/api/v1/engines", nil))), &listed); err != nil {
		t.Fatal(err)
	}
	if len(listed.Engines) != 2 || listed.Engines[0].Alias != "dunlin" || listed.Engines[1].Alias != "mirage" {
		t.Fatalf("remote sessions after the rename = %+v, want dunlin and mirage", listed.Engines)
	}
	if preset := listed.Engines[1].ScreenPreset; preset == nil || *preset != "phone" {
		t.Errorf("screen preset after the rename = %v, want the one chosen under the old name", preset)
	}
}
