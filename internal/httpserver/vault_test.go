package httpserver

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/labstack/echo/v5"

	"sshc/internal/api"
	"sshc/internal/application"
	"sshc/internal/secret"
	"sshc/internal/secret/secrettest"
	"sshc/internal/session"
	"sshc/internal/sshclient"
	"sshc/internal/storage"
)

const testPassphrase = "correct horse battery staple"

func passwordEngine(t *testing.T) (*echo.Echo, *secret.Service) {
	fixture := newPasswordFixture(t)
	return fixture.engine, fixture.service
}

// passwordFixture は、パスワードのルートを載せた engine と、その後ろの vault である。
type passwordFixture struct {
	engine  *echo.Echo
	service *secret.Service
	// transactions は service が vault を書く Manager で、前準備の書き込みにも使う。
	transactions *storage.Manager
	// home は、API の返答ではなく実際に書かれたものを読むテストのためにある。
	home string
}

func newPasswordFixture(t *testing.T) passwordFixture {
	t.Helper()
	return newClockedPasswordFixture(t, time.Now)
}

// newClockedPasswordFixture は、自動ロックの時計を now にした newPasswordFixture である。
func newClockedPasswordFixture(t *testing.T, now func() time.Time) passwordFixture {
	t.Helper()
	home := t.TempDir()
	if err := os.MkdirAll(filepath.Join(home, ".ssh"), 0o700); err != nil {
		t.Fatal(err)
	}
	workspace, err := storage.NewWorkspace(storage.OSFileSystem{}, home)
	if err != nil {
		t.Fatal(err)
	}
	transactions := storage.NewManager(workspace, time.Now, rand.Reader)
	service := secret.NewService(workspace, transactions, now)

	engine := echo.New()
	registerVaultRoutes(engine, VaultHandlers{
		Service: service, Binding: fixedPasswordBinding,
	})
	return passwordFixture{engine: engine, service: service, transactions: transactions, home: home}
}

func passwordEngineWithKeyHosts(
	t *testing.T,
	keyHosts func([]string) (map[string][]string, error),
) (*echo.Echo, *secret.Service, string) {
	t.Helper()
	home := t.TempDir()
	if err := os.MkdirAll(filepath.Join(home, ".ssh"), 0o700); err != nil {
		t.Fatal(err)
	}
	workspace, err := storage.NewWorkspace(storage.OSFileSystem{}, home)
	if err != nil {
		t.Fatal(err)
	}
	service := secret.NewService(workspace, storage.NewManager(workspace, time.Now, rand.Reader), time.Now)
	engine := echo.New()
	registerVaultRoutes(engine, VaultHandlers{
		Service: service, Binding: fixedPasswordBinding,
		KeyHosts: keyHosts,
	})
	return engine, service, home
}

func storeDedicatedKeyPassphrase(t *testing.T, service *secret.Service, home, relativePath, passphrase string) {
	t.Helper()
	workspace, err := storage.NewWorkspace(storage.OSFileSystem{}, home)
	if err != nil {
		t.Fatal(err)
	}
	manager := storage.NewManager(workspace, time.Now, rand.Reader)
	_, err = service.WithConnectionSecretsMutation(secret.ConnectionSecretsMutation{
		KeyPassphrase: &secret.KeyPassphraseMutation{RelativePath: relativePath, Passphrase: passphrase},
	}, func(change storage.Change) (storage.Result, error) {
		return manager.Commit(storage.Request{Operation: "test.key-passphrase", Changes: []storage.Change{change}})
	})
	if err != nil {
		t.Fatal(err)
	}
}

func send(t *testing.T, engine *echo.Echo, method, path, body string, headers map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	request := httptest.NewRequest(method, path, strings.NewReader(body))
	if body != "" {
		request.Header.Set(echo.HeaderContentType, "application/json")
	}
	for name, value := range headers {
		request.Header.Set(name, value)
	}
	recorder := httptest.NewRecorder()
	engine.ServeHTTP(recorder, request)
	return recorder
}

func TestNoPasswordRouteEverReturnsAPassword(t *testing.T) {
	// 腐らせてはならないアサーションである。このファイルの全ルートが
	// 走査対象であり、書き込みを行うものも含め、どの body にも
	// 保存された値が含まれてはならない。
	fixture := newPasswordFixture(t)
	engine, service := fixture.engine, fixture.service
	if err := service.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}
	if err := secrettest.StoreDedicatedPassword(service, fixture.transactions, secrettest.DedicatedPassword{
		Alias: "bastion", Password: "hunter2", Binding: testPasswordBinding,
	}); err != nil {
		t.Fatal(err)
	}

	responses := []*httptest.ResponseRecorder{
		send(t, engine, http.MethodGet, "/api/v1/passwords", "", nil),
		send(t, engine, http.MethodPost, "/api/v1/passwords/unlock", `{"passphrase":"`+testPassphrase+`"}`, nil),
		send(t, engine, http.MethodPost, "/api/v1/passwords/lock", "", nil),
	}
	for index, response := range responses {
		if strings.Contains(response.Body.String(), "hunter2") {
			t.Errorf("response %d contains the stored password: %s", index, response.Body.String())
		}
		if strings.Contains(response.Body.String(), testPassphrase) {
			t.Errorf("response %d contains the vault passphrase", index)
		}
	}
}

func TestStatusReportsWhichHostsHaveAPasswordAndNothingElse(t *testing.T) {
	fixture := newPasswordFixture(t)
	engine, service := fixture.engine, fixture.service
	if err := service.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}
	if err := secrettest.StoreDedicatedPassword(service, fixture.transactions, secrettest.DedicatedPassword{
		Alias: "bastion", Password: "hunter2", Binding: testPasswordBinding,
	}); err != nil {
		t.Fatal(err)
	}

	response := send(t, engine, http.MethodGet, "/api/v1/passwords", "", nil)
	var status struct {
		Exists   bool     `json:"exists"`
		Unlocked bool     `json:"unlocked"`
		Aliases  []string `json:"aliases"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &status); err != nil {
		t.Fatalf("decode: %v (%s)", err, response.Body.String())
	}
	if !status.Exists || !status.Unlocked || len(status.Aliases) != 1 || status.Aliases[0] != "bastion" {
		t.Errorf("status = %#v", status)
	}
}

func TestPasswordVaultStatusAlwaysIncludesDedicatedKeyPassphrasePaths(t *testing.T) {
	engine, _ := passwordEngine(t)
	response := send(t, engine, http.MethodGet, "/api/v1/passwords", "", nil)
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d", response.Code)
	}
	var status map[string]json.RawMessage
	if err := json.Unmarshal(response.Body.Bytes(), &status); err != nil {
		t.Fatal(err)
	}
	value, ok := status["dedicatedKeyPassphrases"]
	if !ok || string(value) != "[]" {
		t.Fatalf("locked status dedicatedKeyPassphrases = %s, present %t", value, ok)
	}
}

func TestStoringRefusesWhileTheVaultIsLocked(t *testing.T) {
	engine, _ := passwordEngine(t)

	response := send(t, engine, http.MethodPut, credentialPath("password", "/office"), `{"secret":"hunter2"}`, nil)
	if response.Code != http.StatusConflict {
		t.Fatalf("code = %d, want 409", response.Code)
	}
}

func TestInitialiseRefusesAShortPassphraseAndDoesNotCreateAVault(t *testing.T) {
	engine, service := passwordEngine(t)

	response := send(t, engine, http.MethodPost, "/api/v1/passwords/initialise", `{"passphrase":"abc"}`, nil)
	if response.Code != http.StatusBadRequest {
		t.Fatalf("code = %d, want 400", response.Code)
	}
	exists, err := service.Exists()
	if err != nil || exists {
		t.Errorf("a vault was created: %v, %v", exists, err)
	}
}

func TestAssignRefusesAPasswordTheHostWouldNeverBeOffered(t *testing.T) {
	// interface はこのフィールドを無効化するが、interface は差し替え
	// 可能でもこちら側はそうではない。blocker があれば保存された
	// パスワードは決して使われず、保存しても無駄に secret をディスクに置くだけになる。
	engine, service := passwordEngine(t)
	if err := service.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}
	if err := service.SetCredential(secret.KindPassword, "office", "hunter2"); err != nil {
		t.Fatal(err)
	}
	registerVaultRoutes(engine, VaultHandlers{
		Service: service, Binding: fixedPasswordBinding,
		Eligibility: func(alias string) (application.PasswordEligibility, error) {
			return application.PasswordEligibility{
				Alias:    alias,
				Storable: false,
				Blockers: []application.Notice{{Code: application.BlockerPasswordAuthenticationOff}},
			}, nil
		},
	})

	recorder := send(t, engine, http.MethodPut, credentialPath("password", "/assign"),
		`{"subject":"bastion","name":"office"}`, nil)
	if recorder.Code != http.StatusConflict {
		t.Fatalf("PUT = %d, want 409: %s", recorder.Code, recorder.Body.String())
	}
	var body struct {
		Code     string   `json:"code"`
		Blockers []string `json:"blockers"`
	}
	if err := json.Unmarshal(recorder.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body.Code != "password_not_storable" {
		t.Errorf("code = %q", body.Code)
	}
	// 理由は拒否と共に運ばれる。理由のない 409 だけでは、ユーザーは
	// 設定が下した判断を vault のせいだと思って探してしまう。
	if len(body.Blockers) != 1 || body.Blockers[0] != application.BlockerPasswordAuthenticationOff {
		t.Errorf("blockers = %#v", body.Blockers)
	}
	// そして何も保存されなかった。
	if service.HasAssignmentFor(secret.KindPassword, "bastion") {
		t.Error("the vault holds a password for a host that refused one")
	}
}

func TestPasswordWritesFailClosedWithoutAuthenticationBinding(t *testing.T) {
	home := t.TempDir()
	workspace, err := storage.NewWorkspace(storage.OSFileSystem{}, home)
	if err != nil {
		t.Fatal(err)
	}
	service := secret.NewService(workspace, storage.NewManager(workspace, time.Now, rand.Reader), time.Now)
	if err := service.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}
	if err := service.SetCredential(secret.KindPassword, "office", "shared"); err != nil {
		t.Fatal(err)
	}
	engine := echo.New()
	registerVaultRoutes(engine, VaultHandlers{Service: service})

	response := send(t, engine, http.MethodPut, credentialPath("password", "/assign"),
		`{"subject":"edge","name":"office"}`, nil)
	if response.Code != http.StatusInternalServerError {
		t.Errorf("password assignment = %d: %s", response.Code, response.Body.String())
	}
	// 本文全体を 1 つの problem として読む。拒否のあとに割り当てへ進むと、
	// 2 つ目の problem が書き足される。
	if code := problemCode(t, response.Body.Bytes()); code != "config_unreadable" {
		t.Errorf("code = %q", code)
	}
	if service.HasAssignmentFor(secret.KindPassword, "edge") {
		t.Fatal("password write without an authentication binding changed the vault")
	}
}

func TestAssignCredentialRefusesAPasswordForADirectKeyButNotAKeyPassphrase(t *testing.T) {
	_, service := passwordEngine(t)
	if err := service.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}
	if err := service.SetCredential(secret.KindPassword, "office", "shared"); err != nil {
		t.Fatal(err)
	}
	if err := service.SetCredential(secret.KindKeyPassphrase, "keys", "phrase"); err != nil {
		t.Fatal(err)
	}
	engine := echo.New()
	registerVaultRoutes(engine, VaultHandlers{
		Service: service, Binding: fixedPasswordBinding,
		Eligibility: func(alias string) (application.PasswordEligibility, error) {
			return application.PasswordEligibility{
				Alias: alias, Storable: false,
				Blockers: []application.Notice{{Code: application.BlockerIdentityFileConfigured}},
			}, nil
		},
	})

	password := send(t, engine, http.MethodPut, credentialPath("password", "/assign"),
		`{"subject":"bastion","name":"office"}`, nil)
	if password.Code != http.StatusConflict || service.BoundFor(secret.KindPassword, "bastion", testPasswordBinding) != "" {
		t.Fatalf("password assignment = %d: %s", password.Code, password.Body.String())
	}
	keyPhrase := send(t, engine, http.MethodPut, credentialPath("key_passphrase", "/assign"),
		`{"subject":"id_ed25519","name":"keys"}`, nil)
	if keyPhrase.Code != http.StatusOK {
		t.Fatalf("key passphrase assignment = %d: %s", keyPhrase.Code, keyPhrase.Body.String())
	}
}

func TestTOTPCredentialCanBeStoredAssignedAndUnassigned(t *testing.T) {
	_, service := passwordEngine(t)
	if err := service.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}
	engine := echo.New()
	registerVaultRoutes(engine, VaultHandlers{Service: service, Binding: fixedPasswordBinding})

	stored := send(t, engine, http.MethodPut, credentialPath("totp", "/production"),
		`{"secret":"JBSWY3DPEHPK3PXP"}`, nil)
	if stored.Code != http.StatusOK || strings.Contains(stored.Body.String(), "JBSWY3DPEHPK3PXP") {
		t.Fatalf("store TOTP = %d: %s", stored.Code, stored.Body.String())
	}
	assigned := send(t, engine, http.MethodPut, credentialPath("totp", "/assign"),
		`{"subject":"bastion","name":"production"}`, nil)
	if assigned.Code != http.StatusOK || service.BoundFor(secret.KindTOTP, "bastion", testPasswordBinding) == "" {
		t.Fatalf("assign TOTP = %d: %s", assigned.Code, assigned.Body.String())
	}
	removed := send(t, engine, http.MethodDelete, credentialPath("totp", "/assign/bastion"), "", nil)
	if removed.Code != http.StatusOK || service.HasAssignmentFor(secret.KindTOTP, "bastion") {
		t.Fatalf("unassign TOTP = %d: %s", removed.Code, removed.Body.String())
	}
}

func TestInvalidTOTPCredentialIsRejectedWithoutPersistence(t *testing.T) {
	_, service := passwordEngine(t)
	if err := service.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}
	engine := echo.New()
	registerVaultRoutes(engine, VaultHandlers{Service: service})

	response := send(t, engine, http.MethodPut, credentialPath("totp", "/broken"),
		`{"secret":"not a setup key!"}`, nil)
	if response.Code != http.StatusBadRequest {
		t.Fatalf("invalid TOTP = %d: %s", response.Code, response.Body.String())
	}
	// 画面は、この語のときだけ、セットアップキーが誤っていることを伝える。
	if code := problemCode(t, response.Body.Bytes()); code != "invalid_totp" {
		t.Errorf("problem code = %q, want invalid_totp", code)
	}
	listed, err := service.Credentials()
	if err != nil || len(listed[secret.KindTOTP]) != 0 {
		t.Fatalf("invalid TOTP was persisted: %#v, %v", listed, err)
	}
}

func TestEligibilityIsReadableAndCarriesTheWarnings(t *testing.T) {
	fixture := newPasswordFixture(t)
	engine, service := fixture.engine, fixture.service
	if err := service.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}
	if err := secrettest.StoreDedicatedPassword(service, fixture.transactions, secrettest.DedicatedPassword{
		Alias: "bastion", Password: "held-back", Binding: strings.Repeat("cd", 32),
	}); err != nil {
		t.Fatal(err)
	}
	registerVaultRoutes(engine, VaultHandlers{
		Service: service, Binding: fixedPasswordBinding,
		Eligibility: func(alias string) (application.PasswordEligibility, error) {
			return application.PasswordEligibility{
				Alias: alias, Storable: true,
				Warnings: []application.Notice{{Code: application.WarnHostKeyUnknown, Detail: "203.0.113.10"}},
			}, nil
		},
	})

	recorder := send(t, engine, http.MethodGet, "/api/v1/passwords/bastion/eligibility", "", nil)
	if recorder.Code != http.StatusOK {
		t.Fatalf("GET = %d: %s", recorder.Code, recorder.Body.String())
	}
	var report api.PasswordEligibility
	if err := json.Unmarshal(recorder.Body.Bytes(), &report); err != nil {
		t.Fatal(err)
	}
	if !report.Storable || len(report.Warnings) != 1 {
		t.Fatalf("report = %#v", report)
	}
	if report.Warnings[0].Code != application.WarnHostKeyUnknown {
		t.Errorf("warning = %#v", report.Warnings[0])
	}
	if report.PasswordBinding == nil || *report.PasswordBinding != api.PasswordEligibilityPasswordBindingStale {
		t.Errorf("password binding = %#v, want stale", report.PasswordBinding)
	}
	if report.TotpBinding == nil || *report.TotpBinding != api.PasswordEligibilityTotpBindingNone {
		t.Errorf("TOTP binding = %#v, want none", report.TotpBinding)
	}
}

// Match exec のように sshc が評価しない設定や、踏み台の循環があると、接続先を 1 つに決められない。接続先の画面が開くたびに読む
// 適否は、結び付けの状態だけを省いて答え、割り当ては理由を付けて断る。
func TestADestinationTheConfigurationDoesNotSettleHasNoBindingToReport(t *testing.T) {
	for _, test := range []struct {
		name string
		err  error
		code string
	}{
		{"match exec", &application.ErrUnresolvable{Alias: "bastion", Codes: []string{"match_exec"}}, "alias_unresolvable"},
		{"no host name", sshclient.ErrNoHostName, "alias_unresolvable"},
		{"jump loop", fmt.Errorf("bastion: %w", sshclient.ErrJumpDepth), "jump_depth_exceeded"},
	} {
		t.Run(test.name, func(t *testing.T) {
			service := newPasswordFixture(t).service
			if err := service.Initialise(testPassphrase); err != nil {
				t.Fatal(err)
			}
			if err := service.SetCredential(secret.KindPassword, "office", "shared"); err != nil {
				t.Fatal(err)
			}
			engine := echo.New()
			registerVaultRoutes(engine, VaultHandlers{
				Service: service,
				Binding: func(string) (string, error) { return "", test.err },
			})

			read := send(t, engine, http.MethodGet, "/api/v1/passwords/bastion/eligibility", "", nil)
			if read.Code != http.StatusOK {
				t.Fatalf("GET = %d: %s", read.Code, read.Body.String())
			}
			var report api.PasswordEligibility
			if err := json.Unmarshal(read.Body.Bytes(), &report); err != nil {
				t.Fatal(err)
			}
			if !report.Storable || report.PasswordBinding != nil || report.TotpBinding != nil {
				t.Errorf("report = %#v, want it storable without binding states", report)
			}

			assigned := send(t, engine, http.MethodPut, credentialPath("password", "/assign"), `{"subject":"bastion","name":"office"}`, nil)
			if code := problemCode(t, assigned.Body.Bytes()); assigned.Code != http.StatusConflict || code != test.code {
				t.Errorf("assignment = %d %q, want 409 %q", assigned.Code, code, test.code)
			}
		})
	}
}

// 設定のファイルを読めないときは、適否も答えられない。
func TestEligibilityFailsWhenTheConfigurationCannotBeRead(t *testing.T) {
	service := newPasswordFixture(t).service
	if err := service.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}
	engine := echo.New()
	registerVaultRoutes(engine, VaultHandlers{
		Service: service,
		Binding: func(string) (string, error) { return "", fs.ErrPermission },
	})

	response := send(t, engine, http.MethodGet, "/api/v1/passwords/bastion/eligibility", "", nil)
	if code := problemCode(t, response.Body.Bytes()); response.Code != http.StatusInternalServerError || code != "config_unreadable" {
		t.Errorf("GET = %d %q, want 500 config_unreadable", response.Code, code)
	}
}

func credentialPath(kind, rest string) string {
	return "/api/v1/credentials/" + kind + rest
}

// 腐らせてはならない走査を、credential を運ぶルートにも広げたもの
// である。書き込みを行うものも含め、すべてに問い合わせ、
// どの body にも値が含まれてはならない。
func TestNoCredentialRouteEverReturnsASecret(t *testing.T) {
	engine, service := passwordEngine(t)
	if err := service.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}

	responses := []*httptest.ResponseRecorder{
		send(t, engine, http.MethodPut, credentialPath("password", "/office"), `{"secret":"hunter2"}`, nil),
		send(t, engine, http.MethodPut, credentialPath("key_passphrase", "/build"), `{"secret":"phrase-2"}`, nil),
		send(t, engine, http.MethodGet, "/api/v1/credentials", "", nil),
		send(t, engine, http.MethodPut, credentialPath("password", "/assign"), `{"subject":"web-1","name":"office"}`, nil),
		send(t, engine, http.MethodGet, "/api/v1/credentials", "", nil),
		send(t, engine, http.MethodDelete, credentialPath("password", "/assign/web-1"), "", nil),
		send(t, engine, http.MethodDelete, credentialPath("password", "/office"), "", nil),
	}
	for index, response := range responses {
		for _, absent := range []string{"hunter2", "phrase-2", testPassphrase} {
			if strings.Contains(response.Body.String(), absent) {
				t.Errorf("response %d carries %q: %s", index, absent, response.Body.String())
			}
		}
	}
}

func TestCredentialsListNamesAndUses(t *testing.T) {
	engine, service := passwordEngine(t)
	if err := service.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}
	send(t, engine, http.MethodPut, credentialPath("password", "/office"), `{"secret":"hunter2"}`, nil)
	send(t, engine, http.MethodPut, credentialPath("password", "/assign"), `{"subject":"web-1","name":"office"}`, nil)
	send(t, engine, http.MethodPut, credentialPath("password", "/assign"), `{"subject":"web-2","name":"office"}`, nil)

	response := send(t, engine, http.MethodGet, "/api/v1/credentials", "", nil)
	if response.Code != http.StatusOK {
		t.Fatalf("list = %d: %s", response.Code, response.Body.String())
	}
	body := response.Body.String()
	for _, want := range []string{"office", "web-1", "web-2"} {
		if !strings.Contains(body, want) {
			t.Errorf("list does not carry %q: %s", want, body)
		}
	}
}

func credentialServer(t *testing.T) (*echo.Echo, *secret.Service, session.Credentials) {
	return credentialServerAt(t, nil)
}

func credentialServerAt(t *testing.T, now func() time.Time) (*echo.Echo, *secret.Service, session.Credentials) {
	t.Helper()
	_, service := passwordEngine(t)
	if err := service.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}
	manager, bootstrap, err := session.NewManager(bytes.NewReader(bytes.Repeat([]byte{0x63}, 4096)))
	if err != nil {
		t.Fatal(err)
	}
	credentials, _, err := manager.BootstrapForSession(bootstrap, "")
	if err != nil {
		t.Fatal(err)
	}
	engine := echo.New()
	engine.Use((Security{ExpectedHost: keyTestHost, ExpectedOrigin: "http://" + keyTestHost, Sessions: manager, WatchLock: neverLocked}).Middleware)
	registry := actionRegistry{}
	addCredentialActions(registry, service)
	actions := ActionHandlers{Sessions: manager, Kinds: registry}
	registerActionRoutes(engine, actions)
	registerVaultRoutes(engine, VaultHandlers{
		Service: service, Binding: fixedPasswordBinding, Actions: actions, Now: now,
	})
	return engine, service, credentials
}

func TestTOTPCodeGenerationReturnsAdjacentCodesWithoutTheProvisioningSecret(t *testing.T) {
	at := time.Unix(59, 0).UTC()
	engine, service, credentials := credentialServerAt(t, func() time.Time { return at })
	const setupKey = "JBSWY3DPEHPK3PXP"
	if err := service.SetCredential(secret.KindTOTP, "tsunami", setupKey); err != nil {
		t.Fatal(err)
	}
	path := "/api/v1/credentials/totp/tsunami/codes"
	if got := sendKeyRequest(t, engine, credentials, http.MethodPost, path, nil, "").Code; got != http.StatusForbidden {
		t.Fatalf("codes without token = %d", got)
	}
	token := issueToken(t, engine, credentials, session.ActionRevealCredential,
		credentialActionTarget(secret.KindTOTP, "tsunami"))
	response := sendKeyRequest(t, engine, credentials, http.MethodPost, path, nil, token)
	if response.Code != http.StatusOK {
		t.Fatalf("codes = %d: %s", response.Code, response.Body.String())
	}
	if got := response.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("Cache-Control = %q", got)
	}
	var codes api.TOTPCodeSet
	if err := json.Unmarshal(response.Body.Bytes(), &codes); err != nil {
		t.Fatal(err)
	}
	if codes.PeriodSeconds != 30 || codes.RemainingSeconds != 1 ||
		len(codes.Previous) != 6 || len(codes.Current) != 6 || len(codes.Next) != 6 {
		t.Fatalf("codes = %#v", codes)
	}
	if strings.Contains(response.Body.String(), setupKey) || strings.Contains(response.Body.String(), "otpauth") {
		t.Fatalf("response exposed provisioning data: %s", response.Body.String())
	}
}

func TestCredentialRevealRequiresAOneTimeTokenAndIsNeverCached(t *testing.T) {
	engine, service, credentials := credentialServer(t)
	if err := service.SetCredential(secret.KindPassword, "office", "saved-password"); err != nil {
		t.Fatal(err)
	}
	if err := service.SetCredential(secret.KindPassword, "other", "other-password"); err != nil {
		t.Fatal(err)
	}
	path := "/api/v1/credentials/password/office/reveal"
	if got := sendKeyRequest(t, engine, credentials, http.MethodPost, path, nil, "").Code; got != http.StatusForbidden {
		t.Fatalf("reveal without token = %d", got)
	}
	otherToken := issueToken(t, engine, credentials, session.ActionRevealCredential, credentialActionTarget(secret.KindPassword, "other"))
	if got := sendKeyRequest(t, engine, credentials, http.MethodPost, path, nil, otherToken).Code; got != http.StatusForbidden {
		t.Fatalf("reveal with another credential token = %d", got)
	}
	token := issueToken(t, engine, credentials, session.ActionRevealCredential, credentialActionTarget(secret.KindPassword, "office"))
	response := sendKeyRequest(t, engine, credentials, http.MethodPost, path, nil, token)
	if response.Code != http.StatusOK {
		t.Fatalf("reveal = %d: %s", response.Code, response.Body.String())
	}
	if got := response.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("Cache-Control = %q", got)
	}
	var revealed api.RevealCredentialResponse
	if err := json.Unmarshal(response.Body.Bytes(), &revealed); err != nil {
		t.Fatal(err)
	}
	if revealed.Kind != "password" || revealed.Name != "office" || revealed.Secret != "saved-password" {
		t.Fatalf("revealed = %#v", revealed)
	}
	if got := sendKeyRequest(t, engine, credentials, http.MethodPost, path, nil, token).Code; got != http.StatusForbidden {
		t.Fatalf("replayed token = %d", got)
	}
}

func TestCredentialEditUpdatesNameAndValueWithoutReturningTheSecret(t *testing.T) {
	engine, service, credentials := credentialServer(t)
	if err := service.SetCredential(secret.KindPassword, "office", "saved-password"); err != nil {
		t.Fatal(err)
	}
	if err := service.AssignBoundCredential(secret.BoundAssignment{Kind: secret.KindPassword, Subject: "web-1", Name: "office", Binding: testPasswordBinding}); err != nil {
		t.Fatal(err)
	}
	body := []byte(`{"name":"shared-office","secret":"rotated-password"}`)
	response := sendKeyRequest(t, engine, credentials, http.MethodPatch, "/api/v1/credentials/password/office", body, "")
	if response.Code != http.StatusOK {
		t.Fatalf("edit = %d: %s", response.Code, response.Body.String())
	}
	if strings.Contains(response.Body.String(), "saved-password") || strings.Contains(response.Body.String(), "rotated-password") {
		t.Fatalf("edit response leaked a secret: %s", response.Body.String())
	}
	if got := service.BoundFor(secret.KindPassword, "web-1", testPasswordBinding); got != "rotated-password" {
		t.Fatalf("assigned password = %q", got)
	}
}

// clientPathEncodings は、名前をパスに入れる書き方を、送り手ごとに並べたものである。
var clientPathEncodings = []struct {
	client string
	encode func(name string) string
}{
	{client: "画面", encode: browserEncoded},
	{client: "CLI", encode: url.PathEscape},
}

// 記号を含む名前の認証情報も、画面と CLI のどちらの書き方で送ったパスからも、その名前のまま
// 保存・表示・編集・削除できる。名前に含まれる %41 は、文字に戻さない。
func TestACredentialNamedWithSymbolsIsManagedFromEitherClient(t *testing.T) {
	for _, name := range []string{"ops@r100", "GitHub (work)", "AWS/prod", "r100%41"} {
		for _, from := range clientPathEncodings {
			t.Run(from.client+"から"+name, func(t *testing.T) {
				manageCredentialAt(t, name, credentialPath("password", "/"+from.encode(name)))
			})
		}
	}
}

// manageCredentialAt は、path へ送った保存・表示・編集・削除が、どれも name の認証情報に届くことを確かめる。
func manageCredentialAt(t *testing.T, name, path string) {
	t.Helper()
	engine, service, credentials := credentialServer(t)

	stored := sendKeyRequest(t, engine, credentials, http.MethodPut, path, []byte(`{"secret":"saved-password"}`), "")
	if stored.Code != http.StatusOK {
		t.Fatalf("保存 = %d: %s", stored.Code, stored.Body.String())
	}
	if got, err := service.Credential(secret.KindPassword, name); err != nil || got != "saved-password" {
		t.Fatalf("保存した %q の値 = %q, %v", name, got, err)
	}

	token := issueToken(t, engine, credentials, session.ActionRevealCredential, credentialActionTarget(secret.KindPassword, name))
	shown := sendKeyRequest(t, engine, credentials, http.MethodPost, path+"/reveal", nil, token)
	if shown.Code != http.StatusOK {
		t.Fatalf("表示 = %d: %s", shown.Code, shown.Body.String())
	}
	var revealed api.RevealCredentialResponse
	if err := json.Unmarshal(shown.Body.Bytes(), &revealed); err != nil {
		t.Fatal(err)
	}
	if revealed.Name != name || revealed.Secret != "saved-password" {
		t.Fatalf("表示した認証情報 = %#v", revealed)
	}

	change, err := json.Marshal(api.UpdateCredentialRequest{Name: name, Secret: "rotated-password"})
	if err != nil {
		t.Fatal(err)
	}
	edited := sendKeyRequest(t, engine, credentials, http.MethodPatch, path, change, "")
	if edited.Code != http.StatusOK {
		t.Fatalf("編集 = %d: %s", edited.Code, edited.Body.String())
	}
	if got, err := service.Credential(secret.KindPassword, name); err != nil || got != "rotated-password" {
		t.Fatalf("編集した %q の値 = %q, %v", name, got, err)
	}

	removed := sendKeyRequest(t, engine, credentials, http.MethodDelete, path, nil, "")
	if removed.Code != http.StatusOK {
		t.Fatalf("削除 = %d: %s", removed.Code, removed.Body.String())
	}
	if _, err := service.Credential(secret.KindPassword, name); !errors.Is(err, secret.ErrUnknownCredential) {
		t.Fatalf("削除したあとの %q = %v", name, err)
	}
}

// 割り当て先のある認証情報は、記号を含む名前でも、使っている接続先を添えて削除を断る。
func TestDeletingACredentialNamedWithSymbolsInUseIsRefusedWithItsUses(t *testing.T) {
	const name = "ops@r100"
	engine, service, credentials := credentialServer(t)
	if err := service.SetCredential(secret.KindPassword, name, "saved-password"); err != nil {
		t.Fatal(err)
	}
	if err := service.AssignBoundCredential(secret.BoundAssignment{Kind: secret.KindPassword, Subject: "mirage", Name: name, Binding: testPasswordBinding}); err != nil {
		t.Fatal(err)
	}
	response := sendKeyRequest(t, engine, credentials, http.MethodDelete, credentialPath("password", "/"+browserEncoded(name)), nil, "")
	if response.Code != http.StatusConflict {
		t.Fatalf("delete = %d: %s", response.Code, response.Body.String())
	}
	if refused := decodeProblem(t, response.Body.Bytes()); refused.Code != "credential_in_use" || !slices.Equal(refused.Blockers, []string{"mirage"}) {
		t.Fatalf("problem = %#v", refused)
	}
}

func TestTOTPCodesAreGeneratedForANameWithSymbolsFromEitherClient(t *testing.T) {
	const name = "GitHub (work)"
	engine, service, credentials := credentialServer(t)
	if err := service.SetCredential(secret.KindTOTP, name, "JBSWY3DPEHPK3PXP"); err != nil {
		t.Fatal(err)
	}
	for _, from := range clientPathEncodings {
		token := issueToken(t, engine, credentials, session.ActionRevealCredential, credentialActionTarget(secret.KindTOTP, name))
		response := sendKeyRequest(t, engine, credentials, http.MethodPost, credentialPath("totp", "/"+from.encode(name)+"/codes"), nil, token)
		if response.Code != http.StatusOK {
			t.Errorf("%sからのコード = %d: %s", from.client, response.Code, response.Body.String())
		}
	}
}

// 鍵のパスは下のフォルダの区切りを含む。画面が区切りも逃がして送っても、共有のパスフレーズの割り当てと、
// その鍵専用のパスフレーズの両方が消える。
func TestUnassigningAKeyInAFolderForgetsItsPassphrase(t *testing.T) {
	const sharedKey, dedicatedKey = "keys/work/id_work", "keys/work/id_release"
	fixture := newPasswordFixture(t)
	if err := fixture.service.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}
	if err := fixture.service.SetCredential(secret.KindKeyPassphrase, "build", "shared-phrase"); err != nil {
		t.Fatal(err)
	}
	if err := fixture.service.AssignCredential(secret.KindKeyPassphrase, sharedKey, "build"); err != nil {
		t.Fatal(err)
	}
	storeDedicatedKeyPassphrase(t, fixture.service, fixture.home, dedicatedKey, "dedicated-phrase")

	for _, key := range []string{sharedKey, dedicatedKey} {
		response := send(t, fixture.engine, http.MethodDelete, credentialPath("key_passphrase", "/assign/"+browserEncoded(key)), "", nil)
		if response.Code != http.StatusOK {
			t.Fatalf("%s の割り当ての解除 = %d: %s", key, response.Code, response.Body.String())
		}
	}

	listed, err := fixture.service.Credentials()
	if err != nil {
		t.Fatal(err)
	}
	if uses := listed[secret.KindKeyPassphrase]["build"]; len(uses) != 0 {
		t.Errorf("共有のパスフレーズの割り当てが残った: %v", uses)
	}
	if dedicated := fixture.service.DedicatedKeyPassphrases(); len(dedicated) != 0 {
		t.Errorf("鍵専用のパスフレーズが残った: %v", dedicated)
	}
}

func TestCredentialsListIncludesNamedAndDedicatedHostUsage(t *testing.T) {
	engine, service, home := passwordEngineWithKeyHosts(t, func(paths []string) (map[string][]string, error) {
		if !slices.Equal(paths, []string{"keys/id_a", "keys/id_b", "keys/id_owned"}) {
			t.Fatalf("key host paths = %#v", paths)
		}
		return map[string][]string{
			"keys/id_a":     {"build-a"},
			"keys/id_b":     {"build-a", "build-b"},
			"keys/id_owned": {"deploy"},
		}, nil
	})
	if err := service.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}
	for _, credential := range []struct {
		kind  secret.Kind
		name  string
		value string
	}{
		{secret.KindPassword, "office", "account-secret-value"},
		{secret.KindKeyPassphrase, "team-phrase", "shared-key-passphrase-value"},
	} {
		if err := service.SetCredential(credential.kind, credential.name, credential.value); err != nil {
			t.Fatal(err)
		}
	}
	if err := service.AssignBoundCredential(secret.BoundAssignment{Kind: secret.KindPassword, Subject: "web-1", Name: "office", Binding: testPasswordBinding}); err != nil {
		t.Fatal(err)
	}
	for _, key := range []string{"keys/id_a", "keys/id_b"} {
		if err := service.AssignCredential(secret.KindKeyPassphrase, key, "team-phrase"); err != nil {
			t.Fatal(err)
		}
	}
	storeDedicatedKeyPassphrase(t, service, home, "keys/id_owned", "owned-key-passphrase-value")

	response := send(t, engine, http.MethodGet, "/api/v1/credentials", "", nil)
	if response.Code != http.StatusOK {
		t.Fatalf("list = %d: %s", response.Code, response.Body.String())
	}
	var answer api.CredentialList
	if err := json.Unmarshal(response.Body.Bytes(), &answer); err != nil {
		t.Fatal(err)
	}
	if !answer.KeyHostUsageComplete {
		t.Fatal("key host usage unexpectedly incomplete")
	}
	byName := map[string]api.Credential{}
	for _, credential := range answer.Credentials {
		byName[credential.Name] = credential
	}
	if office := byName["office"]; !slices.Equal(office.Uses, []string{"web-1"}) || !slices.Equal(office.Hosts, []string{"web-1"}) {
		t.Fatalf("office = %#v", office)
	}
	if team := byName["team-phrase"]; !slices.Equal(team.Uses, []string{"keys/id_a", "keys/id_b"}) ||
		!slices.Equal(team.Hosts, []string{"build-a", "build-b"}) {
		t.Fatalf("team phrase = %#v", team)
	}
	if len(answer.DedicatedKeyPassphrases) != 1 || answer.DedicatedKeyPassphrases[0].Key != "keys/id_owned" ||
		!slices.Equal(answer.DedicatedKeyPassphrases[0].Hosts, []string{"deploy"}) {
		t.Fatalf("dedicated = %#v", answer.DedicatedKeyPassphrases)
	}
	for _, absent := range []string{
		"account-secret-value", "shared-key-passphrase-value", "owned-key-passphrase-value", testPassphrase,
	} {
		if strings.Contains(response.Body.String(), absent) {
			t.Errorf("credential list contains secret %q: %s", absent, response.Body.String())
		}
	}
}

func TestCredentialMutationRemainsSuccessfulWhenKeyHostUsageIsUnavailable(t *testing.T) {
	engine, service, _ := passwordEngineWithKeyHosts(t, func([]string) (map[string][]string, error) {
		return nil, errors.New("broken include graph")
	})
	if err := service.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}
	if err := service.SetCredential(secret.KindKeyPassphrase, "team", "key-secret"); err != nil {
		t.Fatal(err)
	}
	if err := service.AssignCredential(secret.KindKeyPassphrase, "keys/id_team", "team"); err != nil {
		t.Fatal(err)
	}

	response := send(t, engine, http.MethodPut, credentialPath("password", "/office"), `{"secret":"account-secret"}`, nil)
	if response.Code != http.StatusOK {
		t.Fatalf("stored credential reported as failed: %d %s", response.Code, response.Body.String())
	}
	var answer api.CredentialList
	if err := json.Unmarshal(response.Body.Bytes(), &answer); err != nil {
		t.Fatal(err)
	}
	if answer.KeyHostUsageComplete {
		t.Fatal("failed key-host projection reported complete")
	}
	found := false
	for _, credential := range answer.Credentials {
		found = found || credential.Kind == api.CredentialKind(secret.KindPassword) && credential.Name == "office"
	}
	if !found {
		t.Fatalf("successful credential is absent: %s", response.Body.String())
	}
	if strings.Contains(response.Body.String(), "account-secret") || strings.Contains(response.Body.String(), "key-secret") {
		t.Fatalf("response contains a secret: %s", response.Body.String())
	}
}

// 2 台のマシンがまだ指している名前を削除すれば、後でどこか別の
// 場所で両方が壊れる。拒否はどれが使っているかを教える。
func TestDeletingACredentialInUseIsRefusedWithItsUses(t *testing.T) {
	engine, service := passwordEngine(t)
	if err := service.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}
	send(t, engine, http.MethodPut, credentialPath("password", "/office"), `{"secret":"hunter2"}`, nil)
	send(t, engine, http.MethodPut, credentialPath("password", "/assign"), `{"subject":"web-1","name":"office"}`, nil)

	response := send(t, engine, http.MethodDelete, credentialPath("password", "/office"), "", nil)
	if response.Code != http.StatusConflict {
		t.Fatalf("delete of a used credential = %d, want 409: %s", response.Code, response.Body.String())
	}
	if !strings.Contains(response.Body.String(), "web-1") {
		t.Errorf("the refusal does not say what uses it: %s", response.Body.String())
	}
}

// ブラウザが実際に到達する境界における、その分離である。
func TestAHostCannotBePointedAtAKeyPassphraseThroughTheAPI(t *testing.T) {
	engine, service := passwordEngine(t)
	if err := service.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}
	send(t, engine, http.MethodPut, credentialPath("key_passphrase", "/build"), `{"secret":"phrase"}`, nil)

	response := send(t, engine, http.MethodPut, credentialPath("password", "/assign"), `{"subject":"web-1","name":"build"}`, nil)
	if response.Code == http.StatusOK {
		t.Error("a host was pointed at a key passphrase through the API")
	}
}

func TestAnUnknownCredentialKindIsRefused(t *testing.T) {
	engine, service := passwordEngine(t)
	if err := service.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}

	if code := send(t, engine, http.MethodPut, credentialPath("wallet", "/x"), `{"secret":"y"}`, nil).Code; code != http.StatusBadRequest {
		t.Errorf("an unknown kind = %d, want 400", code)
	}
}

func TestEveryCredentialRouteRefusesALockedVault(t *testing.T) {
	engine, service := passwordEngine(t)
	if err := service.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}
	service.Lock()

	for _, call := range []struct{ method, path, body string }{
		{http.MethodGet, "/api/v1/credentials", ""},
		{http.MethodPut, credentialPath("password", "/office"), `{"secret":"x"}`},
		{http.MethodDelete, credentialPath("password", "/office"), ""},
		{http.MethodPut, credentialPath("password", "/assign"), `{"subject":"web-1","name":"office"}`},
		{http.MethodDelete, credentialPath("password", "/assign/web-1"), ""},
	} {
		if code := send(t, engine, call.method, call.path, call.body, nil).Code; code != http.StatusConflict {
			t.Errorf("%s %s while locked = %d, want 409", call.method, call.path, code)
		}
	}
}

// 端から端までの、仕組み全体である。
//
// 1 つの名前の下に secret が 1 つ、それを指すホストが 2 つ、そして
// ホストも secret も指定しないディスク上のファイルがある。これが
// secret に名前を付けて得たものだ。以前は 2 台の同じパスワードは
// 2 つのコピーであり、変更は 2 箇所の編集で、同じものと分かる術がなかった。
func TestOneNamedSecretServesTwoHostsAndTheFileNamesNeither(t *testing.T) {
	fixture := newPasswordFixture(t)
	engine, home := fixture.engine, fixture.home

	if code := send(t, engine, http.MethodPost, "/api/v1/passwords/initialise",
		`{"passphrase":"`+testPassphrase+`"}`, nil).Code; code != http.StatusOK {
		t.Fatalf("initialise = %d", code)
	}
	if code := send(t, engine, http.MethodPut, "/api/v1/credentials/password/office-vm",
		`{"secret":"hunter2"}`, nil).Code; code != http.StatusOK {
		t.Fatalf("store = %d", code)
	}
	for _, alias := range []string{"web-1", "web-2"} {
		body := `{"subject":"` + alias + `","name":"office-vm"}`
		if code := send(t, engine, http.MethodPut, "/api/v1/credentials/password/assign", body, nil).Code; code != http.StatusOK {
			t.Fatalf("assign %s = %d", alias, code)
		}
	}

	listed := send(t, engine, http.MethodGet, "/api/v1/credentials", "", nil)
	var answer api.CredentialList
	if err := json.Unmarshal(listed.Body.Bytes(), &answer); err != nil {
		t.Fatal(err)
	}
	if len(answer.Credentials) != 1 || len(answer.Credentials[0].Uses) != 2 {
		t.Fatalf("the list does not say one name serves two hosts: %s", listed.Body.String())
	}
	if strings.Contains(listed.Body.String(), "hunter2") {
		t.Error("the list carries the secret itself")
	}

	sealed, err := os.ReadFile(filepath.Join(home, ".ssh", filepath.FromSlash(secret.WorkspacePath)))
	if err != nil {
		t.Fatalf("the vault was not written: %v", err)
	}
	for _, absent := range []string{"hunter2", "office-vm", "web-1", "web-2"} {
		if strings.Contains(string(sealed), absent) {
			t.Errorf("the sealed file contains %q in clear", absent)
		}
	}

	// 同じワークスペースに対する 2 つ目の service は、このファイル形式が
	// 存在する理由そのものである、application の次回の実行である。
	workspace, err := storage.NewWorkspace(storage.OSFileSystem{}, home)
	if err != nil {
		t.Fatal(err)
	}
	reopened := secret.NewService(workspace, storage.NewManager(workspace, time.Now, rand.Reader), time.Now)
	if err := reopened.Unlock(testPassphrase); err != nil {
		t.Fatalf("Unlock = %v", err)
	}
	for _, alias := range []string{"web-1", "web-2"} {
		if got := reopened.BoundFor(secret.KindPassword, alias, testPasswordBinding); got != "hunter2" {
			t.Errorf("PasswordFor(%q) = %q, want the one secret both point at", alias, got)
		}
	}
}

// マスターパスワード変更はローカル暗号化だけを変更し、remote同期状態を応答へ
// 混ぜない。remote snapshotは専用の同期鍵で暗号化されている。
func TestChangingTheMasterPasswordReturnsTheLocalVaultState(t *testing.T) {
	fixture := newPasswordFixture(t)
	engine, service := fixture.engine, fixture.service
	if code := send(t, engine, http.MethodPost, "/api/v1/passwords/initialise",
		`{"passphrase":"`+testPassphrase+`"}`, nil).Code; code != http.StatusOK {
		t.Fatal("initialise")
	}
	_ = service

	recorder := send(t, engine, http.MethodPost, "/api/v1/passwords/change",
		`{"current":"`+testPassphrase+`","next":"a different master password"}`, nil)
	if recorder.Code != http.StatusOK {
		t.Fatalf("change = %d: %s", recorder.Code, recorder.Body.String())
	}
	var answer api.ChangeMasterPasswordResult
	if err := json.Unmarshal(recorder.Body.Bytes(), &answer); err != nil {
		t.Fatal(err)
	}
	if !answer.Vault.Exists || !answer.Vault.Unlocked {
		t.Fatalf("vault status = %+v", answer.Vault)
	}

	// そして今動くのは新しい方である。
	if code := send(t, engine, http.MethodPost, "/api/v1/passwords/unlock",
		`{"passphrase":"`+testPassphrase+`"}`, nil).Code; code != http.StatusForbidden {
		t.Error("the old master password still unlocks")
	}
	if code := send(t, engine, http.MethodPost, "/api/v1/passwords/unlock",
		`{"passphrase":"a different master password"}`, nil).Code; code != http.StatusOK {
		t.Error("the new master password does not unlock")
	}
}

func TestVaultProblemClassifiesStorageFailuresWithoutExposingPaths(t *testing.T) {
	tests := []struct {
		name   string
		err    error
		status int
		code   string
	}{
		{name: "permission", err: &os.PathError{Op: "open", Path: "/data/user/0/private", Err: syscall.EACCES}, status: http.StatusInternalServerError, code: "vault_storage_permission_denied"},
		{name: "full", err: &os.PathError{Op: "write", Path: "/data/user/0/private", Err: errDiskFull}, status: http.StatusInsufficientStorage, code: "vault_storage_full"},
		{name: "read-only", err: &os.PathError{Op: "rename", Path: "/data/user/0/private", Err: syscall.EROFS}, status: http.StatusInternalServerError, code: "vault_storage_read_only"},
		{name: "busy", err: secret.ErrStorageBusy, status: http.StatusConflict, code: "workspace_busy"},
		{name: "too many backups", err: fmt.Errorf("commit rekey: %w", secret.ErrTooManyBackups), status: http.StatusConflict, code: "vault_backups_too_many"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			engine := echo.New()
			engine.GET("/", func(c *echo.Context) error { return vaultProblem(c, test.err) })
			recorder := httptest.NewRecorder()
			engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/", nil))
			if recorder.Code != test.status {
				t.Fatalf("status = %d, want %d: %s", recorder.Code, test.status, recorder.Body.String())
			}
			var answer api.Problem
			if err := json.Unmarshal(recorder.Body.Bytes(), &answer); err != nil {
				t.Fatal(err)
			}
			if answer.Code != test.code {
				t.Errorf("code = %q, want %q", answer.Code, test.code)
			}
			if strings.Contains(recorder.Body.String(), "/data/user") {
				t.Errorf("response exposed a private path: %s", recorder.Body.String())
			}
		})
	}
}

func TestVaultProblemReportsTheExactVaultSchemaDirection(t *testing.T) {
	for _, test := range []struct {
		name  string
		found int
		code  string
	}{
		{name: "older", found: 3, code: "vault_schema_older"},
		{name: "newer", found: 5, code: "vault_schema_newer"},
	} {
		t.Run(test.name, func(t *testing.T) {
			engine := echo.New()
			engine.GET("/", func(c *echo.Context) error {
				return vaultProblem(c, &secret.SchemaVersionError{Found: test.found, Supported: 4})
			})
			recorder := httptest.NewRecorder()
			engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/", nil))
			if recorder.Code != http.StatusConflict {
				t.Fatalf("status = %d: %s", recorder.Code, recorder.Body.String())
			}
			var answer api.Problem
			if err := json.Unmarshal(recorder.Body.Bytes(), &answer); err != nil {
				t.Fatal(err)
			}
			if answer.Code != test.code || answer.CurrentVersion == nil || *answer.CurrentVersion != test.found ||
				answer.RequiredVersion == nil || *answer.RequiredVersion != 4 {
				t.Fatalf("problem = %#v", answer)
			}
		})
	}
}

func TestVaultProblemReportsTheExactFailingMigrationWithoutItsCause(t *testing.T) {
	engine := echo.New()
	engine.GET("/", func(c *echo.Context) error {
		return vaultProblem(c, &secret.MigrationError{
			From: 4, To: 5, Cause: errors.New("private migration detail"),
		})
	})
	recorder := httptest.NewRecorder()
	engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/", nil))
	if recorder.Code != http.StatusConflict {
		t.Fatalf("status = %d: %s", recorder.Code, recorder.Body.String())
	}
	var answer api.Problem
	if err := json.Unmarshal(recorder.Body.Bytes(), &answer); err != nil {
		t.Fatal(err)
	}
	if answer.Code != "vault_migration_failed" || answer.CurrentVersion == nil || *answer.CurrentVersion != 4 ||
		answer.RequiredVersion == nil || *answer.RequiredVersion != 5 {
		t.Fatalf("problem = %#v", answer)
	}
	if strings.Contains(recorder.Body.String(), "private migration detail") {
		t.Fatalf("problem exposed the internal migration cause: %s", recorder.Body.String())
	}
}

func TestResetUnsupportedVaultRequiresAnExplicitAcknowledgement(t *testing.T) {
	engine, _ := passwordEngine(t)
	for _, body := range []string{
		`{"passphrase":"` + testPassphrase + `"}`,
		`{"passphrase":"` + testPassphrase + `","acknowledged":false}`,
	} {
		response := send(t, engine, http.MethodPost, "/api/v1/passwords/reset-unsupported", body, nil)
		if response.Code != http.StatusBadRequest || !strings.Contains(response.Body.String(), "vault_reset_acknowledgement_required") {
			t.Fatalf("reset without acknowledgement = %d: %s", response.Code, response.Body.String())
		}
	}
}

func TestOperatingTheScreenPutsOffTheAutoLockAndReadingTheStatusDoesNot(t *testing.T) {
	clock := time.Date(2026, 12, 23, 9, 0, 0, 0, time.UTC)
	fixture := newClockedPasswordFixture(t, func() time.Time { return clock })
	engine, service := fixture.engine, fixture.service
	if err := service.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}

	clock = clock.Add(secret.IdleTimeout - time.Hour)
	if response := send(t, engine, http.MethodPost, "/api/v1/passwords/user-operation", "", nil); response.Code != http.StatusNoContent {
		t.Fatalf("user operation = %d %s", response.Code, response.Body.String())
	}
	clock = clock.Add(secret.IdleTimeout - time.Hour)
	if response := send(t, engine, http.MethodGet, "/api/v1/passwords", "", nil); !strings.Contains(response.Body.String(), `"unlocked":true`) {
		t.Fatalf("the vault locked within the idle timeout of the operation: %s", response.Body.String())
	}

	clock = clock.Add(time.Hour)
	if response := send(t, engine, http.MethodPost, "/api/v1/passwords/user-operation", "", nil); response.Code != http.StatusConflict || !strings.Contains(response.Body.String(), "vault_locked") {
		t.Fatalf("user operation after the idle timeout = %d %s", response.Code, response.Body.String())
	}
}

func TestBrowserCannotManuallyLockPasswordlessVault(t *testing.T) {
	engine, service := passwordEngine(t)
	if err := service.Initialise(""); err != nil {
		t.Fatal(err)
	}
	response := send(t, engine, http.MethodPost, "/api/v1/passwords/lock", `{}`, nil)
	if response.Code != http.StatusOK || !service.Unlocked() {
		t.Fatalf("lock status=%d unlocked=%v", response.Code, service.Unlocked())
	}
	var status api.PasswordVaultStatus
	if err := json.Unmarshal(response.Body.Bytes(), &status); err != nil {
		t.Fatal(err)
	}
	if !status.Unlocked || status.Passwordless == nil || !*status.Passwordless {
		t.Fatal("response did not preserve passwordless state")
	}
	if err := service.ChangeMasterPassword(context.Background(), "", testPassphrase); err != nil {
		t.Fatal(err)
	}
	response = send(t, engine, http.MethodPost, "/api/v1/passwords/lock", `{}`, nil)
	if response.Code != http.StatusOK || service.Unlocked() {
		t.Fatal("password-protected vault did not lock")
	}
}

// 別の版が書いた Vault は開けないので、engine はロックされたままになる。
// ロック画面の「作り直す」は本番と同じ middleware の順を通っても
// handler まで届き、Vault を開いた状態に戻さなければならない。
func TestAVaultWrittenByANewerVersionCanBeResetWhileTheEngineIsLocked(t *testing.T) {
	home := t.TempDir()
	if err := os.MkdirAll(filepath.Join(home, ".ssh"), 0o700); err != nil {
		t.Fatal(err)
	}
	workspace, err := storage.NewWorkspace(storage.OSFileSystem{}, home)
	if err != nil {
		t.Fatal(err)
	}
	writer := secret.NewService(workspace, storage.NewManager(workspace, time.Now, rand.Reader), time.Now)
	if err := writer.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}
	sealed, err := writer.SealDocument([]byte(`{"schemaVersion":999}`))
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(workspace.Root(), filepath.FromSlash(secret.WorkspacePath)), sealed, 0o600); err != nil {
		t.Fatal(err)
	}
	writer.Lock()
	passwords := secret.NewService(workspace, storage.NewManager(workspace, time.Now, rand.Reader), time.Now)
	if err := passwords.Unlock(testPassphrase); !errors.Is(err, secret.ErrNewerSchema) {
		t.Fatalf("Unlock = %v, want the newer-schema refusal", err)
	}

	manager, bootstrap, err := session.NewManager(bytes.NewReader(bytes.Repeat([]byte{0x5c}, 96)))
	if err != nil {
		t.Fatal(err)
	}
	credentials, _, err := manager.BootstrapForSession(bootstrap, "")
	if err != nil {
		t.Fatal(err)
	}
	const host = "127.0.0.1:43123"
	server, err := New(Options{
		Listener: fakeListener{address: &net.TCPAddr{IP: net.IP{127, 0, 0, 1}, Port: 43123}},
		Sessions: manager,
		Vault:    passwords,
	})
	if err != nil {
		t.Fatal(err)
	}
	body := `{"passphrase":"` + testPassphrase + `","acknowledged":true}`
	request := httptest.NewRequest(http.MethodPost, "/api/v1/passwords/reset-unsupported", strings.NewReader(body))
	request.Host = host
	request.Header.Set("Sec-Fetch-Site", "same-origin")
	request.Header.Set(echo.HeaderOrigin, "http://"+host)
	request.Header.Set(echo.HeaderContentType, "application/json")
	request.Header.Set(CSRFHeader, credentials.CSRFToken)
	request.AddCookie(&http.Cookie{Name: SessionCookie, Value: credentials.SessionID})
	response := httptest.NewRecorder()
	server.http.Handler.ServeHTTP(response, request)

	if response.Code != http.StatusOK {
		t.Fatalf("reset while locked = %d: %s", response.Code, response.Body.String())
	}
	if !passwords.Unlocked() {
		t.Fatal("the reset vault is still locked")
	}
}
