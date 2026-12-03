package httpserver

import (
	"go/ast"
	"maps"
	"net/http"
	"net/http/httptest"
	"testing"
)

// shadowSessionCookie は、127.0.0.1 の別のポートのページ（悪性の接続先のエンジンを別タブで開いた
// 中継の画面など）が JS で置いた `Path=/api/v1/session` の sshc_session である。ブラウザはパスの長い
// cookie を先に送るので、このページの Path=/ の cookie より先に届く。
var shadowSessionCookie = http.Header{"Cookie": {SessionCookie + "=shadow"}}

// cookieTheBrowserHolds は、応答の Set-Cookie を反映したあとに、ブラウザが Path=/ に持つ cookie を返す。
func cookieTheBrowserHolds(response *httptest.ResponseRecorder, before *http.Cookie) *http.Cookie {
	if cookies := response.Result().Cookies(); len(cookies) > 0 {
		return cookies[0]
	}
	return before
}

func TestRecoveringWithAShadowCookieSentFirstKeepsTheOpenTabsSignedIn(t *testing.T) {
	entrance := newBrowserEntranceServer(t)
	openTab := entrance.enter(t, "/api/v1/session/bootstrap", browserVisit{},
		http.Header{"X-Sshc-Bootstrap": {entrance.bootstrap}})

	// 2 枚目のタブを開くと、ブラウザ登録で入り直す。
	newTab := entrance.send(http.MethodPost, "/api/v1/session/recover",
		browserVisit{browserToken: openTab.browserToken, cookie: openTab.cookie}, shadowSessionCookie)
	if newTab.Code != http.StatusOK {
		t.Fatalf("recover = %d: %s", newTab.Code, newTab.Body.String())
	}

	openTab.cookie = cookieTheBrowserHolds(newTab, openTab.cookie)
	if code := entrance.probe(openTab); code != http.StatusNoContent {
		t.Fatalf("the tab that was already open = %d after another tab recovered, want it still signed in", code)
	}
}

func TestBootstrappingWithAShadowCookieSentFirstKeepsTheOpenTabsSignedIn(t *testing.T) {
	entrance := newBrowserEntranceServer(t)
	openTab := entrance.enter(t, "/api/v1/session/bootstrap", browserVisit{},
		http.Header{"X-Sshc-Bootstrap": {entrance.bootstrap}})

	// もう一度 `sshc open` を実行して、出た URL を同じブラウザの 2 枚目のタブで開く。
	printed, err := entrance.sessions.Reissue()
	if err != nil {
		t.Fatal(err)
	}
	newTab := entrance.send(http.MethodPost, "/api/v1/session/bootstrap",
		browserVisit{browserToken: openTab.browserToken, cookie: openTab.cookie},
		http.Header{"Cookie": shadowSessionCookie["Cookie"], "X-Sshc-Bootstrap": {printed}})
	if newTab.Code != http.StatusOK {
		t.Fatalf("bootstrap = %d: %s", newTab.Code, newTab.Body.String())
	}

	openTab.cookie = cookieTheBrowserHolds(newTab, openTab.cookie)
	if code := entrance.probe(openTab); code != http.StatusNoContent {
		t.Fatalf("the tab that was already open = %d after another tab bootstrapped, want it still signed in", code)
	}
}

// sessionCookieReaders は、要求から sshc_session の cookie を読んでよい関数と、その理由である。
var sessionCookieReaders = map[string]string{
	"sessionCookieValues": "同じ名前の cookie をすべて返し、どれが有効かはセッションの側で選ばせる",
	"CLIHandlers.RevokeCLISession": "/cli/ はハンドオフのシークレットを求めるので CLI だけが呼び、" +
		"CLI の HTTP クライアントは自分の cookie を1つだけ送る",
}

// 同じ名前の cookie は複数届きうる。先頭の1つだけを読む入口が1か所でもあると、別のポートのページが
// 置いた cookie で、このマシンの画面のほかのタブが切れる。要求の cookie を読む所を限っておく。
func TestNoOtherFunctionReadsTheSessionCookieFromTheRequest(t *testing.T) {
	source := readPackageSource(t)
	declarations := maps.Clone(source.functions)
	maps.Copy(declarations, source.methods)
	for name := range sessionCookieReaders {
		if declarations[name] == nil {
			t.Errorf("sessionCookieReaders に挙げた %s がソースに無い", name)
		}
	}
	for name, declaration := range declarations {
		if declaration.Body == nil || sessionCookieReaders[name] != "" {
			continue
		}
		ast.Inspect(declaration.Body, func(node ast.Node) bool {
			if call, ok := node.(*ast.CallExpr); ok && readsSessionCookie(call) {
				t.Errorf("%s（%s）が sshc_session の cookie を読んでいる。sessionCookieValues を通す",
					name, source.fileSet.Position(call.Pos()))
			}
			return true
		})
	}
}

// readsSessionCookie は、call が request.Cookie(SessionCookie) か request.CookiesNamed(SessionCookie) かを返す。
func readsSessionCookie(call *ast.CallExpr) bool {
	selector, ok := call.Fun.(*ast.SelectorExpr)
	if !ok || len(call.Args) != 1 || (selector.Sel.Name != "Cookie" && selector.Sel.Name != "CookiesNamed") {
		return false
	}
	switch argument := call.Args[0].(type) {
	case *ast.Ident:
		return argument.Name == "SessionCookie"
	case *ast.SelectorExpr:
		return argument.Sel.Name == "SessionCookie"
	}
	return false
}
