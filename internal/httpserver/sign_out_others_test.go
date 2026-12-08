package httpserver

import (
	"net/http"
	"testing"

	"github.com/labstack/echo/v5"
)

func TestSigningOutTheOtherBrowsersKeepsOnlyTheBrowserThatAsked(t *testing.T) {
	sessions, asking, other := twoSignedInBrowsers(t)
	store, askingToken, otherToken := registeredBrowsers(t)
	engine := echo.New()
	// Security の Middleware の代わりに、確かめ終えたサインインのセッションだけを要求に載せる。
	engine.Use(func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c *echo.Context) error {
			c.Set(SessionContextKey, asking.SessionID)
			return next(c)
		}
	})
	handlers := Handlers{Sessions: sessions, BrowserAuth: store}
	engine.POST("/api/v1/session/sign-out-others", handlers.SignOutOthers)

	response := send(t, engine, http.MethodPost, "/api/v1/session/sign-out-others", "",
		map[string]string{BrowserTokenHeader: askingToken})
	if response.Code != http.StatusNoContent {
		t.Fatalf("sign out others = %d: %s", response.Code, response.Body.String())
	}

	if signedIn(sessions, other) {
		t.Error("the other browser is still signed in")
	}
	if recovers(t, store, otherToken) {
		t.Error("the other browser's registration still recovers a session")
	}
	if !signedIn(sessions, asking) {
		t.Error("the browser that asked was signed out")
	}
	if !recovers(t, store, askingToken) {
		t.Error("the browser that asked lost its registration")
	}
}

// ロック画面には、マスターパスワードを知らない人も届く。そこからほかのブラウザを締め出せてはならない。
func TestSigningOutTheOtherBrowsersIsRefusedWhileTheVaultIsLocked(t *testing.T) {
	security, host, credentials := gatedSecurity(t, func() bool { return false })
	recorder := runGuarded(t, host, security, credentials, http.MethodPost, "/api/v1/session/sign-out-others")
	if recorder.Code != http.StatusConflict {
		t.Fatalf("sign out others while locked = %d, want 409", recorder.Code)
	}
}
