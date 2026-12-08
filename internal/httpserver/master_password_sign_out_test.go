package httpserver

import (
	"crypto/rand"
	"net/http"
	"os"
	"testing"

	"github.com/labstack/echo/v5"

	"sshc/internal/browserauth"
	"sshc/internal/session"
	"sshc/internal/storage"
)

func twoSignedInBrowsers(t *testing.T) (sessions *session.Manager, first, second session.Credentials) {
	t.Helper()
	sessions, _, err := session.NewManager(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	if first, _, err = sessions.JoinOrIssue("", ""); err != nil {
		t.Fatal(err)
	}
	if second, _, err = sessions.JoinOrIssue("", ""); err != nil {
		t.Fatal(err)
	}
	return sessions, first, second
}

func signedIn(sessions *session.Manager, credentials session.Credentials) bool {
	_, valid := sessions.WatchRevocation(credentials.SessionID)
	return valid
}

func TestChangingTheMasterPasswordInABrowserSignsOutTheOtherBrowsers(t *testing.T) {
	service := newCLIVaultService(t)
	if err := service.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}
	sessions, changing, other := twoSignedInBrowsers(t)
	engine := echo.New()
	// Security の Middleware の代わりに、確かめ終えたサインインのセッションだけを要求に載せる。
	engine.Use(func(next echo.HandlerFunc) echo.HandlerFunc {
		return func(c *echo.Context) error {
			c.Set(SessionContextKey, changing.SessionID)
			return next(c)
		}
	})
	registerVaultRoutes(engine, VaultHandlers{
		Service: service, Entrance: browserauth.Entrance{Sessions: sessions}, Binding: fixedPasswordBinding,
	})

	wrong := send(t, engine, http.MethodPost, "/api/v1/passwords/change",
		`{"current":"not the master password","next":"a different master password"}`, nil)
	if wrong.Code == http.StatusOK || !signedIn(sessions, other) {
		t.Fatalf("a refused change = %d, the other browser signed in = %v; want a refusal that signs nobody out", wrong.Code, signedIn(sessions, other))
	}

	changed := send(t, engine, http.MethodPost, "/api/v1/passwords/change",
		`{"current":"`+testPassphrase+`","next":"a different master password"}`, nil)
	if changed.Code != http.StatusOK {
		t.Fatalf("change = %d: %s", changed.Code, changed.Body.String())
	}
	if signedIn(sessions, other) {
		t.Error("the other browser is still signed in after the master password changed")
	}
	if !signedIn(sessions, changing) {
		t.Error("the browser that changed the master password was signed out")
	}
}

func TestChangingTheMasterPasswordFromTheCommandLineSignsOutEveryBrowser(t *testing.T) {
	service := newCLIVaultService(t)
	if err := service.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}
	sessions, first, second := twoSignedInBrowsers(t)
	commandLine, err := sessions.IssueExpiring(cliSessionExpiry)
	if err != nil {
		t.Fatal(err)
	}
	engine := connectEngine(t, CLIHandlers{Secret: testCLISecret, Vault: service, Bootstrap: sessions})

	response := send(t, engine, http.MethodPost, testVaultChangePath,
		`{"current":"`+testPassphrase+`","next":"another valid password"}`, cliHeaders(testCLISecret))
	if response.Code != http.StatusNoContent {
		t.Fatalf("change = %d: %s", response.Code, response.Body.String())
	}

	if signedIn(sessions, first) || signedIn(sessions, second) {
		t.Error("a browser is still signed in after the master password changed")
	}
	// 実行中のコマンドは途中で断らない。
	if !signedIn(sessions, commandLine) {
		t.Error("a running command lost its session")
	}
}

// registeredBrowsers は、登録を2つ持つ登録の置き場と、その2つの登録 token を返す。
func registeredBrowsers(t *testing.T) (store *browserauth.Store, first, second string) {
	t.Helper()
	workspace, err := storage.NewWorkspace(storage.OSFileSystem{}, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	store = browserauth.NewStore(workspace, rand.Reader)
	if first, _, err = store.Register(""); err != nil {
		t.Fatal(err)
	}
	if second, _, err = store.Register(""); err != nil {
		t.Fatal(err)
	}
	return store, first, second
}

func recovers(t *testing.T, store *browserauth.Store, token string) bool {
	t.Helper()
	recovery, err := store.Recover(token)
	if err != nil {
		t.Fatal(err)
	}
	return recovery.Accepted()
}

func TestTheBrowserThatNamesItsRegistrationKeepsItAfterChangingTheMasterPassword(t *testing.T) {
	service := newCLIVaultService(t)
	if err := service.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}
	store, changing, other := registeredBrowsers(t)
	engine := echo.New()
	registerVaultRoutes(engine, VaultHandlers{
		Service: service, Entrance: browserauth.Entrance{Registrations: store}, Binding: fixedPasswordBinding,
	})

	changed := send(t, engine, http.MethodPost, "/api/v1/passwords/change",
		`{"current":"`+testPassphrase+`","next":"a different master password"}`,
		map[string]string{BrowserTokenHeader: changing})
	if changed.Code != http.StatusOK {
		t.Fatalf("change = %d: %s", changed.Code, changed.Body.String())
	}

	if recovers(t, store, other) {
		t.Error("the other browser's registration still recovers a session")
	}
	if !recovers(t, store, changing) {
		t.Error("the browser that changed the master password lost its registration")
	}
}

func TestChangingTheMasterPasswordFromTheCommandLineRemovesEveryRegistration(t *testing.T) {
	service := newCLIVaultService(t)
	if err := service.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}
	store, first, second := registeredBrowsers(t)
	engine := connectEngine(t, CLIHandlers{Secret: testCLISecret, Vault: service, BrowserAuth: store})

	response := send(t, engine, http.MethodPost, testVaultChangePath,
		`{"current":"`+testPassphrase+`","next":"another valid password"}`, cliHeaders(testCLISecret))
	if response.Code != http.StatusNoContent {
		t.Fatalf("change = %d: %s", response.Code, response.Body.String())
	}

	if recovers(t, store, first) || recovers(t, store, second) {
		t.Error("a browser's registration still recovers a session")
	}
}

func TestAChangeWhoseRegistrationsCouldNotBeRemovedStillAnswersThatThePasswordChanged(t *testing.T) {
	service := newCLIVaultService(t)
	if err := service.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}
	store, _, _ := registeredBrowsers(t)
	if err := os.WriteFile(store.Path(), []byte("not a registration document"), 0o600); err != nil {
		t.Fatal(err)
	}
	web := echo.New()
	registerVaultRoutes(web, VaultHandlers{
		Service: service, Entrance: browserauth.Entrance{Registrations: store}, Binding: fixedPasswordBinding,
	})
	commandLine := connectEngine(t, CLIHandlers{Secret: testCLISecret, Vault: service, BrowserAuth: store})

	fromBrowser := send(t, web, http.MethodPost, "/api/v1/passwords/change",
		`{"current":"`+testPassphrase+`","next":"a different master password"}`, nil)
	if fromBrowser.Code != http.StatusOK {
		t.Fatalf("change from a browser = %d: %s", fromBrowser.Code, fromBrowser.Body.String())
	}
	fromCommandLine := send(t, commandLine, http.MethodPost, testVaultChangePath,
		`{"current":"a different master password","next":"another valid password"}`, cliHeaders(testCLISecret))
	if fromCommandLine.Code != http.StatusNoContent {
		t.Fatalf("change from the command line = %d: %s", fromCommandLine.Code, fromCommandLine.Body.String())
	}
}
