package acceptance_test

import (
	"encoding/json"
	"net/http"
	"testing"
)

// TestOpeningAnSSHSessionStartsNoProcess は、B2 の中心的な主張である。
//
// 対話セッションが外部の ssh プロセスや PTY 中継を使用しないことを検証する。
func TestOpeningAnSSHSessionStartsNoProcess(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	f.terminal.reset()

	response := f.do(http.MethodPost, "/api/v1/terminal/sessions",
		mustJSON(t, map[string]any{"kind": "ssh", "alias": "bastion"}))
	status := response.StatusCode
	body := readBody(t, response)
	if status != http.StatusCreated {
		t.Fatalf("open an ssh session = %d: %s", status, body)
	}

	var opened struct {
		Session struct {
			ID string `json:"id"`
		} `json:"session"`
	}
	if err := json.Unmarshal([]byte(body), &opened); err != nil {
		t.Fatal(err)
	}
	// 開いたものは閉じる。閉じれば、まだハンドシェイクの途中の接続もそこで止まる。
	defer readBody(t, f.do(http.MethodDelete, "/api/v1/terminal/sessions/"+opened.Session.ID, nil))

	if launched := f.terminal.launched(); len(launched) != 0 {
		t.Fatalf("an ssh session went through the PTY seam: %#v", launched)
	}
}

// 設定が解決できない alias では、セッションそのものを作らない。
//
// 設定の問題は接続画面が既に表示できる。ターミナルに理由を書く必要が無いばかりか、
// 書けば「接続を試みた」という誤りになる。
//
// 例は Match exec である。この解決器は何も実行しないので、exec の結果に
// 依存する設定は値を推測せず「解決できない」と返す。
//
// かつてここは ProxyCommand ひとつ、次いで ProxyCommand + ProxyJump を例に
// していた。前者はこのアプリケーションが断っていただけで、後者は OpenSSH が
// 先に読んだ方を黙って使う設定なので、どちらも「解決できない」例ではない。
func TestAnUnresolvableAliasOpensNoSession(t *testing.T) {
	t.Parallel()
	f := newFixture(t)
	mustWrite(t, f.root+"/config", []byte(""+
		"Host refused\n"+
		"\tHostName 203.0.113.10\n"+
		"Match exec \"true\"\n"+
		"\tPort 2222\n"), 0o600)

	response := f.do(http.MethodPost, "/api/v1/terminal/sessions",
		mustJSON(t, map[string]any{"kind": "ssh", "alias": "refused"}))
	status := response.StatusCode
	body := readBody(t, response)
	if status < 400 || status >= 500 {
		t.Fatalf("a ProxyCommand alias = %d: %s", status, body)
	}

	listing := f.do(http.MethodGet, "/api/v1/terminal/sessions", nil)
	sessions := readBody(t, listing)
	if sessions != "" && sessionCount(t, sessions) != 0 {
		t.Fatalf("a refused alias left a session behind: %s", sessions)
	}
}

func sessionCount(t *testing.T, body string) int {
	t.Helper()
	var listing struct {
		Sessions []json.RawMessage `json:"sessions"`
	}
	if err := json.Unmarshal([]byte(body), &listing); err != nil {
		t.Fatal(err)
	}
	return len(listing.Sessions)
}
