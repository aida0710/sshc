package httpserver

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"sshc/internal/api"
)

// problemOf は、断られた応答の理由を読む。
func problemOf(t *testing.T, response *httptest.ResponseRecorder) api.Problem {
	t.Helper()
	var answer api.Problem
	if err := json.Unmarshal(response.Body.Bytes(), &answer); err != nil {
		t.Fatalf("answer %d: %v: %s", response.Code, err, response.Body.String())
	}
	return answer
}

// 空き容量が無くて登録を消せなくても、サインアウトしたブラウザのセッションは残らない。同じ登録から入った
// ほかのセッションも残らない。
func TestSigningOutOnAFullDiskStillEndsEverySessionOfTheBrowser(t *testing.T) {
	entrance := newBrowserEntranceServer(t)
	leaving := entrance.enter(t, "/api/v1/session/bootstrap", browserVisit{},
		http.Header{"X-Sshc-Bootstrap": {entrance.bootstrap}})
	leaving = entrance.enter(t, "/api/v1/session/recover", leaving, nil)
	sameRegistration := entrance.enter(t, "/api/v1/session/recover", browserVisit{browserToken: leaving.browserToken}, nil)
	leaving.browserToken = sameRegistration.browserToken

	entrance.disk.setFull(true)
	answered := entrance.send(http.MethodPost, "/api/v1/session/sign-out", leaving, nil)

	if answered.Code != http.StatusInsufficientStorage || problemOf(t, answered).Code != "browser_registration_storage_full" {
		t.Errorf("sign-out on a full disk = %d %s, want 507 browser_registration_storage_full", answered.Code, answered.Body.String())
	}
	if cookies := answered.Result().Cookies(); len(cookies) != 1 || cookies[0].MaxAge >= 0 {
		t.Errorf("sign-out on a full disk set the cookies %v, want the session cookie cleared", cookies)
	}
	if code := entrance.probe(leaving); code != http.StatusUnauthorized {
		t.Errorf("the session of the browser that signed out = %d, want it ended", code)
	}
	if code := entrance.probe(sameRegistration); code != http.StatusUnauthorized {
		t.Errorf("another session of the same registration = %d, want it ended", code)
	}
}

// 空き容量が無くて登録できなくても、sshc open の URL からは入れる。登録できなかった理由も伝える。
func TestABootstrapOnAFullDiskEntersWithoutRegisteringTheBrowser(t *testing.T) {
	entrance := newBrowserEntranceServer(t)
	entrance.disk.setFull(true)

	response := entrance.send(http.MethodPost, "/api/v1/session/bootstrap", browserVisit{},
		http.Header{"X-Sshc-Bootstrap": {entrance.bootstrap}})

	if response.Code != http.StatusOK {
		t.Fatalf("bootstrap on a full disk = %d: %s", response.Code, response.Body.String())
	}
	var entered api.BootstrapResponse
	if err := json.Unmarshal(response.Body.Bytes(), &entered); err != nil {
		t.Fatal(err)
	}
	if entered.BrowserToken != nil {
		t.Error("a browser that was not registered received a registration token")
	}
	if entered.RegistrationFailure == nil || *entered.RegistrationFailure != "browser_registration_storage_full" {
		t.Errorf("the reason the browser was not registered = %v, want browser_registration_storage_full", entered.RegistrationFailure)
	}
	if code := entrance.probe(browserVisit{cookie: response.Result().Cookies()[0], csrf: entered.CsrfToken}); code != http.StatusNoContent {
		t.Errorf("the session entered on a full disk = %d, want it usable", code)
	}
}

// 登録から入り直すには、差し替えた token を保存しなければならない。空き容量が無ければ理由を付けて断り、
// 容量を空けたあとは同じ token で入れる。
func TestRecoveringOnAFullDiskIsRefusedWithTheReasonAndWorksOnceThereIsSpace(t *testing.T) {
	entrance := newBrowserEntranceServer(t)
	registered := entrance.enter(t, "/api/v1/session/bootstrap", browserVisit{},
		http.Header{"X-Sshc-Bootstrap": {entrance.bootstrap}})
	returning := browserVisit{browserToken: registered.browserToken}

	entrance.disk.setFull(true)
	refused := entrance.send(http.MethodPost, "/api/v1/session/recover", returning, nil)
	if refused.Code != http.StatusInsufficientStorage || problemOf(t, refused).Code != "browser_registration_storage_full" {
		t.Errorf("recover on a full disk = %d %s, want 507 browser_registration_storage_full", refused.Code, refused.Body.String())
	}

	entrance.disk.setFull(false)
	entrance.enter(t, "/api/v1/session/recover", returning, nil)
}

// 複製した登録をディスクから消せなくても、複製した側のセッションは残さない。正規のブラウザが、登録から入り直したときも、
// sshc open の URL で入ったときも同じである。
func TestTheCopiersSessionEndsEvenWhenTheCopiedRegistrationCannotBeRemoved(t *testing.T) {
	for name, comeBack := range map[string]func(t *testing.T, entrance *browserEntranceServer, genuine browserVisit){
		"through the registration": func(t *testing.T, entrance *browserEntranceServer, genuine browserVisit) {
			refused := entrance.send(http.MethodPost, "/api/v1/session/recover", browserVisit{browserToken: genuine.browserToken}, nil)
			if refused.Code != http.StatusInsufficientStorage {
				t.Errorf("recover on a full disk = %d %s, want 507", refused.Code, refused.Body.String())
			}
		},
		"through a sshc open URL": func(t *testing.T, entrance *browserEntranceServer, genuine browserVisit) {
			bootstrap, err := entrance.sessions.Reissue()
			if err != nil {
				t.Fatal(err)
			}
			entrance.enter(t, "/api/v1/session/bootstrap", browserVisit{browserToken: genuine.browserToken},
				http.Header{"X-Sshc-Bootstrap": {bootstrap}})
		},
	} {
		t.Run(name, func(t *testing.T) {
			entrance := newBrowserEntranceServer(t)
			genuine := entrance.enter(t, "/api/v1/session/bootstrap", browserVisit{},
				http.Header{"X-Sshc-Bootstrap": {entrance.bootstrap}})
			copier := entrance.enter(t, "/api/v1/session/recover", browserVisit{browserToken: genuine.browserToken}, nil)
			if saved := entrance.send(http.MethodPost, "/api/v1/session/confirm-registration", copier, nil); saved.Code != http.StatusNoContent {
				t.Fatalf("confirm-registration = %d: %s", saved.Code, saved.Body.String())
			}
			entrance.now = entrance.now.Add(2 * time.Minute)

			entrance.disk.setFull(true)
			comeBack(t, entrance, genuine)

			if code := entrance.probe(copier); code != http.StatusUnauthorized {
				t.Errorf("the copier's session after detection on a full disk = %d, want it ended", code)
			}
		})
	}
}
