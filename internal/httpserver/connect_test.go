package httpserver

import (
	"crypto/rand"
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/labstack/echo/v5"

	"sshc/internal/handoff"
	"sshc/internal/secret"
	"sshc/internal/secret/secrettest"
	"sshc/internal/storage"
	"sshc/internal/terminal"
)

var testPasswordBinding = strings.Repeat("ab", 32)

func fixedPasswordBinding(string) (string, error) { return testPasswordBinding, nil }

// routeBoundTo は、行き先と、その手前の hops のどれにも binding を返す RouteBindings である。
func routeBoundTo(binding string, hops ...string) func(string) (map[string]string, error) {
	return func(alias string) (map[string]string, error) {
		bindings := map[string]string{alias: binding}
		for _, hop := range hops {
			bindings[hop] = binding
		}
		return bindings, nil
	}
}

func connectEngine(t *testing.T, handlers CLIHandlers) *echo.Echo {
	t.Helper()
	engine := echo.New()
	registerCLIRoutes(engine, handlers)
	return engine
}

// アカウントのパスワードが、鍵のパスフレーズとして返ることは無い。
//
// 名前空間が別だからである。混ぜれば、ローカルの鍵を開くためのシークレットが
// リモートへログインパスワードとして送られる。
func TestAnAccountPasswordNeverComesBackAsAKeyPassphrase(t *testing.T) {
	const cliSecret = "the secret for this run"
	home := t.TempDir()
	if err := os.MkdirAll(filepath.Join(home, ".ssh"), 0o700); err != nil {
		t.Fatal(err)
	}
	workspace, err := storage.NewWorkspace(storage.OSFileSystem{}, home)
	if err != nil {
		t.Fatal(err)
	}
	transactions := storage.NewManager(workspace, time.Now, rand.Reader)
	vault := secret.NewService(workspace, transactions, time.Now)
	if err := vault.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}
	if err := secrettest.StoreDedicatedPassword(vault, transactions, secrettest.DedicatedPassword{
		Alias: "bastion", Password: "legacy-password", Binding: testPasswordBinding,
	}); err != nil {
		t.Fatal(err)
	}
	engine := connectEngine(t, CLIHandlers{
		Secret: cliSecret, Vault: vault, RouteBindings: routeBoundTo(testPasswordBinding),
	})
	recorder := send(t, engine, http.MethodPost, ConnectPath, `{"alias":"bastion"}`,
		map[string]string{handoff.HeaderName: cliSecret})
	if recorder.Code != http.StatusOK {
		t.Fatalf("connect = %d: %s", recorder.Code, recorder.Body.String())
	}
	var answer connectResponse
	if err := json.Unmarshal(recorder.Body.Bytes(), &answer); err != nil {
		t.Fatal(err)
	}
	if len(answer.Passphrases) != 0 {
		t.Fatalf("an account password came back as a key passphrase: %+v", answer)
	}
	// 自分の欄には載る。保存してあるのに使わないなら、保存させる意味が無い。
	if answer.Passwords["bastion"] != "legacy-password" {
		t.Fatalf("the stored account password did not reach the command line: %+v", answer)
	}
	if answer.PasswordBindings["bastion"] != testPasswordBinding {
		t.Fatalf("the destination binding did not accompany the password: %+v", answer)
	}

	retargeted := connectEngine(t, CLIHandlers{
		Secret: cliSecret, Vault: vault, RouteBindings: routeBoundTo(strings.Repeat("cd", 32)),
	})
	refused := send(t, retargeted, http.MethodPost, ConnectPath, `{"alias":"bastion"}`,
		map[string]string{handoff.HeaderName: cliSecret})
	var after connectResponse
	if err := json.Unmarshal(refused.Body.Bytes(), &after); err != nil {
		t.Fatal(err)
	}
	if len(after.Passwords) != 0 || len(after.PasswordBindings) != 0 {
		t.Fatalf("retargeted connection received a saved password: %+v", after)
	}
	if len(after.StalePasswords) != 1 || after.StalePasswords[0] != "bastion" {
		t.Fatalf("retargeted connection did not explain the held password: %+v", after)
	}
}

func TestTOTPProvisioningTravelsOnlyForTheBoundJumpChain(t *testing.T) {
	const cliSecret = "the secret for this run"
	home := t.TempDir()
	if err := os.MkdirAll(filepath.Join(home, ".ssh"), 0o700); err != nil {
		t.Fatal(err)
	}
	workspace, err := storage.NewWorkspace(storage.OSFileSystem{}, home)
	if err != nil {
		t.Fatal(err)
	}
	vault := secret.NewService(workspace, storage.NewManager(workspace, time.Now, rand.Reader), time.Now)
	if err := vault.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}
	if err := vault.SetCredential(secret.KindTOTP, "edge-token", "JBSWY3DPEHPK3PXP"); err != nil {
		t.Fatal(err)
	}
	if err := vault.AssignBoundCredential(secret.BoundAssignment{Kind: secret.KindTOTP, Subject: "edge", Name: "edge-token", Binding: testPasswordBinding}); err != nil {
		t.Fatal(err)
	}
	engine := connectEngine(t, CLIHandlers{
		Secret: cliSecret, Vault: vault,
		Aliases:       func(alias string) []string { return []string{"edge", alias} },
		RouteBindings: routeBoundTo(testPasswordBinding, "edge"),
	})
	recorder := send(t, engine, http.MethodPost, ConnectPath, `{"alias":"target"}`,
		map[string]string{handoff.HeaderName: cliSecret})
	var answer connectResponse
	if err := json.Unmarshal(recorder.Body.Bytes(), &answer); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(answer.TOTPs["edge"], "secret=JBSWY3DPEHPK3PXP") ||
		answer.TOTPBindings["edge"] != testPasswordBinding || answer.TOTPs["target"] != "" {
		t.Fatalf("TOTP chain response = %+v", answer)
	}

	stale := connectEngine(t, CLIHandlers{
		Secret: cliSecret, Vault: vault,
		Aliases:       func(alias string) []string { return []string{"edge", alias} },
		RouteBindings: routeBoundTo(strings.Repeat("cd", 32), "edge"),
	})
	response := send(t, stale, http.MethodPost, ConnectPath, `{"alias":"target"}`,
		map[string]string{handoff.HeaderName: cliSecret})
	answer = connectResponse{}
	if err := json.Unmarshal(response.Body.Bytes(), &answer); err != nil {
		t.Fatal(err)
	}
	if len(answer.TOTPs) != 0 || len(answer.StaleTOTPs) != 1 || answer.StaleTOTPs[0] != "edge" {
		t.Fatalf("stale TOTP response = %+v", answer)
	}
}

// 接続 1 回で、ルートの認証先は一度だけ解く。途中で設定が変わっても、パスワードと
// TOTP は同じ認証先に結び付いた値として返る。
func TestConnectResolvesTheRouteBindingsOnceForPasswordAndTOTP(t *testing.T) {
	const cliSecret = "the secret for this run"
	home := t.TempDir()
	if err := os.MkdirAll(filepath.Join(home, ".ssh"), 0o700); err != nil {
		t.Fatal(err)
	}
	workspace, err := storage.NewWorkspace(storage.OSFileSystem{}, home)
	if err != nil {
		t.Fatal(err)
	}
	transactions := storage.NewManager(workspace, time.Now, rand.Reader)
	vault := secret.NewService(workspace, transactions, time.Now)
	if err := vault.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}
	if err := secrettest.StoreDedicatedPassword(vault, transactions, secrettest.DedicatedPassword{
		Alias: "edge", Password: "the way in", Binding: testPasswordBinding,
	}); err != nil {
		t.Fatal(err)
	}
	if err := vault.SetCredential(secret.KindTOTP, "edge-token", "JBSWY3DPEHPK3PXP"); err != nil {
		t.Fatal(err)
	}
	if err := vault.AssignBoundCredential(secret.BoundAssignment{Kind: secret.KindTOTP, Subject: "edge", Name: "edge-token", Binding: testPasswordBinding}); err != nil {
		t.Fatal(err)
	}
	// 2 回目からは別の認証先を返す。解き直せば、TOTP だけが古い認証先の値として断られる。
	resolutions := 0
	engine := connectEngine(t, CLIHandlers{
		Secret: cliSecret, Vault: vault,
		Aliases: func(alias string) []string { return []string{"edge", alias} },
		RouteBindings: func(alias string) (map[string]string, error) {
			resolutions++
			if resolutions == 1 {
				return routeBoundTo(testPasswordBinding, "edge")(alias)
			}
			return routeBoundTo(strings.Repeat("cd", 32), "edge")(alias)
		},
	})

	recorder := send(t, engine, http.MethodPost, ConnectPath, `{"alias":"target"}`,
		map[string]string{handoff.HeaderName: cliSecret})
	if recorder.Code != http.StatusOK {
		t.Fatalf("connect = %d: %s", recorder.Code, recorder.Body.String())
	}
	var answer connectResponse
	if err := json.Unmarshal(recorder.Body.Bytes(), &answer); err != nil {
		t.Fatal(err)
	}
	if resolutions != 1 {
		t.Fatalf("route bindings resolved %d times, want once", resolutions)
	}
	if answer.Passwords["edge"] != "the way in" || answer.PasswordBindings["edge"] != testPasswordBinding {
		t.Fatalf("password answer = %+v", answer)
	}
	if !strings.Contains(answer.TOTPs["edge"], "secret=JBSWY3DPEHPK3PXP") ||
		answer.TOTPBindings["edge"] != testPasswordBinding || len(answer.StaleTOTPs) != 0 {
		t.Fatalf("TOTP answer = %+v", answer)
	}
}

// 保存済みアカウントパスワードだけを持つ alias は、鍵についての結果を持たない。
// 返るのはパスワードひとつであり、鍵の欄は空のままである。
func TestAnAliasWithOnlyAnAccountPasswordCarriesNoKey(t *testing.T) {
	const cliSecret = "the secret for this run"
	home := t.TempDir()
	if err := os.MkdirAll(filepath.Join(home, ".ssh"), 0o700); err != nil {
		t.Fatal(err)
	}
	workspace, err := storage.NewWorkspace(storage.OSFileSystem{}, home)
	if err != nil {
		t.Fatal(err)
	}
	transactions := storage.NewManager(workspace, time.Now, rand.Reader)
	vault := secret.NewService(workspace, transactions, time.Now)
	if err := vault.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}
	if err := secrettest.StoreDedicatedPassword(vault, transactions, secrettest.DedicatedPassword{
		Alias: "password-only", Password: "stored-account-password", Binding: testPasswordBinding,
	}); err != nil {
		t.Fatal(err)
	}
	engine := connectEngine(t, CLIHandlers{
		Secret: cliSecret, Vault: vault, RouteBindings: routeBoundTo(testPasswordBinding),
	})
	recorder := send(t, engine, http.MethodPost, ConnectPath, `{"alias":"password-only"}`,
		map[string]string{handoff.HeaderName: cliSecret})
	if recorder.Code != http.StatusOK {
		t.Fatalf("connect = %d: %s", recorder.Code, recorder.Body.String())
	}
	var answer connectResponse
	if err := json.Unmarshal(recorder.Body.Bytes(), &answer); err != nil {
		t.Fatal(err)
	}
	if len(answer.Passphrases) != 0 {
		t.Fatalf("a stored account password produced a key answer: %+v", answer)
	}
	if answer.Passwords["password-only"] != "stored-account-password" {
		t.Fatalf("the stored account password did not reach the command line: %+v", answer)
	}
}

// 連鎖ぶんを返す。ProxyJump の手前に立つホストも、それ自身が alias である。
//
// 同時に、返すのはこの接続に現れるものだけである。保管庫の一覧にはしない。
func TestConnectCarriesThePasswordsOfTheWholeJumpChain(t *testing.T) {
	const cliSecret = "the secret for this run"
	home := t.TempDir()
	if err := os.MkdirAll(filepath.Join(home, ".ssh"), 0o700); err != nil {
		t.Fatal(err)
	}
	workspace, err := storage.NewWorkspace(storage.OSFileSystem{}, home)
	if err != nil {
		t.Fatal(err)
	}
	transactions := storage.NewManager(workspace, time.Now, rand.Reader)
	vault := secret.NewService(workspace, transactions, time.Now)
	if err := vault.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}
	for alias, password := range map[string]string{
		"far": "the destination", "edge": "the way in", "elsewhere": "nothing to do with this",
	} {
		if err := secrettest.StoreDedicatedPassword(vault, transactions, secrettest.DedicatedPassword{
			Alias: alias, Password: password, Binding: testPasswordBinding,
		}); err != nil {
			t.Fatal(err)
		}
	}
	engine := connectEngine(t, CLIHandlers{
		Secret: cliSecret, Vault: vault,
		Aliases:       func(alias string) []string { return []string{"edge", alias} },
		RouteBindings: routeBoundTo(testPasswordBinding, "edge"),
	})

	recorder := send(t, engine, http.MethodPost, ConnectPath, `{"alias":"far"}`,
		map[string]string{handoff.HeaderName: cliSecret})
	if recorder.Code != http.StatusOK {
		t.Fatalf("connect = %d: %s", recorder.Code, recorder.Body.String())
	}
	var answer connectResponse
	if err := json.Unmarshal(recorder.Body.Bytes(), &answer); err != nil {
		t.Fatal(err)
	}

	if answer.Passwords["far"] != "the destination" || answer.Passwords["edge"] != "the way in" {
		t.Fatalf("the chain did not arrive whole: %+v", answer.Passwords)
	}
	// 尋ねられた接続に現れないものは返さない。
	if _, listed := answer.Passwords["elsewhere"]; listed {
		t.Fatalf("the answer listed the vault: %+v", answer.Passwords)
	}
}

func TestConnectAnswersWithTheKeyPassphraseForTheDirectStoredKey(t *testing.T) {
	const cliSecret = "the secret for this run"
	home := t.TempDir()
	if err := os.MkdirAll(filepath.Join(home, ".ssh"), 0o700); err != nil {
		t.Fatal(err)
	}
	workspace, err := storage.NewWorkspace(storage.OSFileSystem{}, home)
	if err != nil {
		t.Fatal(err)
	}
	vault := secret.NewService(workspace, storage.NewManager(workspace, time.Now, rand.Reader), time.Now)
	if err := vault.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}
	if err := vault.SetCredential(secret.KindKeyPassphrase, "server-key", "saved key phrase"); err != nil {
		t.Fatal(err)
	}
	if err := vault.AssignCredential(secret.KindKeyPassphrase, "id_ed25519_server", "server-key"); err != nil {
		t.Fatal(err)
	}

	engine := connectEngine(t, CLIHandlers{
		Secret: cliSecret, Vault: vault,
		WorkspaceKeys: func(alias string) ([]string, error) {
			if alias != "bastion" {
				return nil, nil
			}
			return []string{"id_ed25519_server"}, nil
		},
	})
	recorder := send(t, engine, http.MethodPost, ConnectPath, `{"alias":"bastion"}`,
		map[string]string{handoff.HeaderName: cliSecret})
	if recorder.Code != http.StatusOK {
		t.Fatalf("connect = %d: %s", recorder.Code, recorder.Body.String())
	}
	var answer connectResponse
	if err := json.Unmarshal(recorder.Body.Bytes(), &answer); err != nil {
		t.Fatal(err)
	}
	// 結果そのものが返る。単回トークンにしていたのは、引き換える相手が
	// 別のプログラムだったからである。要求を出したユーザー本人が受け取るなら、
	// 発行と引き換えを分ける理由が無い。
	if answer.Passphrases["id_ed25519_server"] == "" {
		t.Fatalf("connect answer = %+v, want the stored passphrase under its key path", answer)
	}
}

func TestConnectDoesNotFallBackToAnAccountPasswordWhenKeyResolutionFails(t *testing.T) {
	const cliSecret = "the secret for this run"
	home := t.TempDir()
	if err := os.MkdirAll(filepath.Join(home, ".ssh"), 0o700); err != nil {
		t.Fatal(err)
	}
	workspace, err := storage.NewWorkspace(storage.OSFileSystem{}, home)
	if err != nil {
		t.Fatal(err)
	}
	transactions := storage.NewManager(workspace, time.Now, rand.Reader)
	vault := secret.NewService(workspace, transactions, time.Now)
	if err := vault.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}
	if err := secrettest.StoreDedicatedPassword(vault, transactions, secrettest.DedicatedPassword{
		Alias: "bastion", Password: "stored-password", Binding: testPasswordBinding,
	}); err != nil {
		t.Fatal(err)
	}
	engine := connectEngine(t, CLIHandlers{
		Secret: cliSecret, Vault: vault,
		WorkspaceKeys: func(string) ([]string, error) {
			return nil, os.ErrPermission
		},
	})
	recorder := send(t, engine, http.MethodPost, ConnectPath, `{"alias":"bastion"}`,
		map[string]string{handoff.HeaderName: cliSecret})
	var answer connectResponse
	if err := json.Unmarshal(recorder.Body.Bytes(), &answer); err != nil {
		t.Fatal(err)
	}
	if len(answer.Passphrases) != 0 {
		t.Fatal("an unreadable key policy fell back to the account-password namespace")
	}
}

// secret がなければ、このエンドポイントは何も語らない。alias が
// 未知であることも、パスワードが保存されていることも、いないことも。
func TestConnectRefusesWithoutTheSecretAndSaysNothingElse(t *testing.T) {
	engine := connectEngine(t, CLIHandlers{Secret: "the secret for this run"})

	for _, presented := range []string{"", "the wrong secret", "the secret for this ru"} {
		recorder := send(t, engine, http.MethodPost, ConnectPath, `{"alias":"bastion"}`,
			map[string]string{handoff.HeaderName: presented})
		if recorder.Code != http.StatusUnauthorized {
			t.Errorf("with %q = %d, want 401", presented, recorder.Code)
		}
		if recorder.Body.Len() != 0 {
			t.Errorf("with %q the body is %q", presented, recorder.Body.String())
		}
	}
}

// /cli/ に足したルートも、handler で検査を書かなくてもシークレットなしでは届かない。
// Challenge だけは、CLI がシークレットを見せる前に呼ぶので例外である。
func TestEveryCLIRouteExceptChallengeRefusesAMissingOrWrongSecret(t *testing.T) {
	stopped := false
	engine := connectEngine(t, CLIHandlers{
		Secret: "the secret for this run", Vault: newCLIVaultService(t),
		StopEngine:    func() { stopped = true },
		RemoteEngines: fakeRemoteEngines{},
	})

	checked := 0
	for _, route := range engine.Router().Routes() {
		if !strings.HasPrefix(route.Path, cliPrefix+"/") || route.Path == ChallengePath || route.Method == echo.RouteNotFound {
			continue
		}
		checked++
		for _, presented := range []string{"", "the wrong secret"} {
			recorder := send(t, engine, route.Method, route.Path, `{}`, map[string]string{handoff.HeaderName: presented})
			if recorder.Code != http.StatusUnauthorized || recorder.Body.Len() != 0 {
				t.Errorf("%s %s with %q = %d %q, want an empty 401", route.Method, route.Path, presented, recorder.Code, recorder.Body.String())
			}
		}
	}
	// 接続、ブラウザを開く、CLI セッションの発行と取り消し、状態、停止、接続先のエンジンを
	// 開く、Vault の 6 本。
	const authenticatedCLIRoutes = 13
	if checked != authenticatedCLIRoutes {
		t.Errorf("checked %d /cli/ routes, want %d", checked, authenticatedCLIRoutes)
	}
	if stopped {
		t.Error("a request without the secret stopped the engine")
	}
}

// handoff を書けなかったサーバーは、すべてを受け入れるのではなく
// 何も受け入れない。
func TestConnectWithNoSecretConfiguredRefusesEveryone(t *testing.T) {
	engine := connectEngine(t, CLIHandlers{})
	recorder := send(t, engine, http.MethodPost, ConnectPath, `{"alias":"bastion"}`,
		map[string]string{handoff.HeaderName: ""})
	if recorder.Code != http.StatusUnauthorized {
		t.Errorf("= %d, want 401", recorder.Code)
	}
}

// vault がない場合の結果はトークンなしの接続であり、それは正常な接続である。
// OpenSSH 自身がパスワードを尋ねる。
func TestConnectAnswersWithNothingWhenNothingIsStored(t *testing.T) {
	const secret = "the secret for this run"
	engine := connectEngine(t, CLIHandlers{
		Secret:   secret,
		Warnings: func(string) []string { return []string{"ProxyCommand runs on connect"} },
	})

	recorder := send(t, engine, http.MethodPost, ConnectPath, `{"alias":"bastion"}`,
		map[string]string{handoff.HeaderName: secret})
	if recorder.Code != http.StatusOK {
		t.Fatalf("= %d: %s", recorder.Code, recorder.Body.String())
	}
	var answer connectResponse
	if err := json.Unmarshal(recorder.Body.Bytes(), &answer); err != nil {
		t.Fatal(err)
	}
	if len(answer.Passphrases) != 0 {
		t.Errorf("a token was minted with no vault: %+v", answer)
	}
	if len(answer.Warnings) != 1 {
		t.Errorf("the warnings did not travel: %+v", answer)
	}
}

func TestConnectRefusesAnAliasItWouldNotPutOnACommandLine(t *testing.T) {
	const secret = "the secret for this run"
	engine := connectEngine(t, CLIHandlers{Secret: secret})
	for _, alias := range []string{"", "-oProxyCommand=id", "a b", "a;b"} {
		body := `{"alias":"` + alias + `"}`
		recorder := send(t, engine, http.MethodPost, ConnectPath, body,
			map[string]string{handoff.HeaderName: secret})
		if recorder.Code != http.StatusBadRequest {
			t.Errorf("alias %q = %d, want 400", alias, recorder.Code)
			continue
		}
		if code := problemCode(t, recorder.Body.Bytes()); code != "unsafe_alias" {
			t.Errorf("alias %q was refused with code %q, want unsafe_alias", alias, code)
		}
	}
}

// シークレットを確かめたあとの断りは、problem の code で理由を名乗る。CLI はその code を
// 「the engine refused the request (code X)」に載せるので、本文の無い status だと
// どの断りも http_error になり、理由を追えない。シークレットを持たない要求の断りは、
// 変わらず本文の無い 401 である（TestEveryCLIRouteExceptChallengeRefusesAMissingOrWrongSecret）。
func TestAuthenticatedCLIRequestsAreRefusedWithTheirReasonCode(t *testing.T) {
	const secret = "the secret for this run"
	engine := connectEngine(t, CLIHandlers{Secret: secret})
	authenticated := map[string]string{handoff.HeaderName: secret}
	for _, refusal := range []struct {
		name       string
		method     string
		path       string
		body       string
		headers    map[string]string
		wantStatus int
		wantCode   string
	}{
		{
			name: "connect with a body that is not JSON", method: http.MethodPost, path: ConnectPath,
			body:       `{"alias":"bastion"}`,
			headers:    map[string]string{handoff.HeaderName: secret, echo.HeaderContentType: "text/plain"},
			wantStatus: http.StatusUnsupportedMediaType, wantCode: "unsupported_media_type",
		},
		{
			name: "connect with a malformed body", method: http.MethodPost, path: ConnectPath,
			body: `{"alias":"bastion"}}`, headers: authenticated,
			wantStatus: http.StatusBadRequest, wantCode: "invalid_request",
		},
		{
			name: "connect with a body over the limit", method: http.MethodPost, path: ConnectPath,
			body: `{"alias":"` + strings.Repeat("a", maxConnectBody) + `"}`, headers: authenticated,
			wantStatus: http.StatusRequestEntityTooLarge, wantCode: "request_body_too_large",
		},
		{
			name: "open on an engine that cannot issue a browser URL", method: http.MethodPost, path: OpenPath,
			body: `{}`, headers: authenticated,
			wantStatus: http.StatusServiceUnavailable, wantCode: "bootstrap_unavailable",
		},
		{
			name: "status on an engine whose Vault cannot be read", method: http.MethodGet, path: StatusPath,
			headers:    authenticated,
			wantStatus: http.StatusInternalServerError, wantCode: "vault_unreadable",
		},
	} {
		t.Run(refusal.name, func(t *testing.T) {
			recorder := send(t, engine, refusal.method, refusal.path, refusal.body, refusal.headers)
			if recorder.Code != refusal.wantStatus {
				t.Fatalf("status = %d, want %d: %q", recorder.Code, refusal.wantStatus, recorder.Body.String())
			}
			if contentType := recorder.Header().Get(echo.HeaderContentType); contentType != "application/problem+json" {
				t.Errorf("Content-Type = %q, want application/problem+json", contentType)
			}
			if code := problemCode(t, recorder.Body.Bytes()); code != refusal.wantCode {
				t.Errorf("code = %q, want %q", code, refusal.wantCode)
			}
		})
	}
}

// メニューバーと終了確認が使う API であり、実行中の本数だけを数える。
// で、終了済みは残っていても数に入らない。閉じてよいかを問うための数だからだ。
func TestStatusAnswersWithTheLockAndTheLiveCount(t *testing.T) {
	const cliSecret = "the secret for this run"
	home := t.TempDir()
	if err := os.MkdirAll(filepath.Join(home, ".ssh"), 0o700); err != nil {
		t.Fatal(err)
	}
	workspace, err := storage.NewWorkspace(storage.OSFileSystem{}, home)
	if err != nil {
		t.Fatal(err)
	}
	vault := secret.NewService(workspace, storage.NewManager(workspace, time.Now, rand.Reader), time.Now)
	if err := vault.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}
	engine := connectEngine(t, CLIHandlers{
		Secret: cliSecret, Vault: vault, LiveTerminalCount: func() int { return 3 },
	})

	recorder := send(t, engine, http.MethodGet, StatusPath, "",
		map[string]string{handoff.HeaderName: cliSecret})
	if recorder.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", recorder.Code, recorder.Body.String())
	}
	var answer CLIStatus
	if err := json.Unmarshal(recorder.Body.Bytes(), &answer); err != nil {
		t.Fatal(err)
	}
	if !answer.Vault || !answer.Unlocked || answer.Sessions != 3 {
		t.Fatalf("answer = %+v", answer)
	}
}

// handoff と status が異なる owner や protocol を名乗ると、CLI は別の engine に
// 接続したことを検出できない。合成の根が同じ値を route まで渡すことを検査する。
func TestCLIStatusIncludesOwner(t *testing.T) {
	const cliSecret = "the secret for this run"
	service := newCLIVaultService(t)
	server, err := New(Options{
		Listener:        fakeListener{address: &net.TCPAddr{IP: net.IP{127, 0, 0, 1}, Port: 43123}},
		CLISecret:       cliSecret,
		Vault:           service,
		Owner:           handoff.OwnerEngine,
		Version:         "v1.2.3-test",
		ProtocolVersion: handoff.ProtocolVersion,
	})
	if err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(http.MethodGet, StatusPath, nil)
	request.Host = "127.0.0.1:43123"
	request.Header.Set(handoff.HeaderName, cliSecret)
	response := httptest.NewRecorder()
	server.http.Handler.ServeHTTP(response, request)
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", response.Code, response.Body.String())
	}
	var answer CLIStatus
	if err := json.Unmarshal(response.Body.Bytes(), &answer); err != nil {
		t.Fatal(err)
	}
	if answer.Owner != handoff.OwnerEngine || answer.Version != "v1.2.3-test" || answer.ProtocolVersion != handoff.ProtocolVersion {
		t.Fatalf("identity = owner %q, version %q, protocol %d", answer.Owner, answer.Version, answer.ProtocolVersion)
	}
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(response.Body.Bytes(), &raw); err != nil {
		t.Fatal(err)
	}
	if len(raw) != 7 {
		t.Fatalf("status fields = %v, want exact CLIStatus shape", raw)
	}
}

// vault が未作成ならパスワードを尋ねない。
func TestStatusSaysThereIsNoVaultToUnlock(t *testing.T) {
	const cliSecret = "the secret for this run"
	home := t.TempDir()
	if err := os.MkdirAll(filepath.Join(home, ".ssh"), 0o700); err != nil {
		t.Fatal(err)
	}
	workspace, err := storage.NewWorkspace(storage.OSFileSystem{}, home)
	if err != nil {
		t.Fatal(err)
	}
	// Initialise を呼ばない。新規インストール直後の姿である。
	vault := secret.NewService(workspace, storage.NewManager(workspace, time.Now, rand.Reader), time.Now)
	engine := connectEngine(t, CLIHandlers{Secret: cliSecret, Vault: vault})

	recorder := send(t, engine, http.MethodGet, StatusPath, "",
		map[string]string{handoff.HeaderName: cliSecret})
	if recorder.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", recorder.Code, recorder.Body.String())
	}
	var answer CLIStatus
	if err := json.Unmarshal(recorder.Body.Bytes(), &answer); err != nil {
		t.Fatal(err)
	}
	if answer.Vault {
		t.Fatalf("answer = %+v, want no vault", answer)
	}
}

// handoff のシークレットを持たないものには応答しない。
func TestStatusRefusesWithoutTheSecret(t *testing.T) {
	engine := connectEngine(t, CLIHandlers{Secret: "the secret for this run"})
	if recorder := send(t, engine, http.MethodGet, StatusPath, "", nil); recorder.Code != http.StatusUnauthorized {
		t.Fatalf("status = %d, want 401", recorder.Code)
	}
}

// countLiveTerminals が実際に「実行中」を数えていることを、registry を組み立てずに見る。
// 終了済み（Exited が非 nil）を混ぜても、数に入るのは実行中ものだけである。
func TestCountLiveTerminalsCountsOnlyTheOnesStillRunning(t *testing.T) {
	views := []terminal.View{
		{ID: "running-1"},
		{ID: "finished", Exited: &terminal.ExitInfo{Code: 0}},
		{ID: "running-2"},
		{ID: "running-3"},
	}
	if got := countLiveTerminals(views); got != 3 {
		t.Fatalf("countLiveTerminals = %d, want 3", got)
	}
}

// CLI からロック解除した状態は engine に保持され、Web UI でも共有される。
func TestUnlockOpensTheVaultFromTheCommandLine(t *testing.T) {
	const cliSecret = "the secret for this run"
	home := t.TempDir()
	if err := os.MkdirAll(filepath.Join(home, ".ssh"), 0o700); err != nil {
		t.Fatal(err)
	}
	workspace, err := storage.NewWorkspace(storage.OSFileSystem{}, home)
	if err != nil {
		t.Fatal(err)
	}
	vault := secret.NewService(workspace, storage.NewManager(workspace, time.Now, rand.Reader), time.Now)
	if err := vault.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}
	vault.Lock()
	engine := connectEngine(t, CLIHandlers{Secret: cliSecret, Vault: vault})

	body := `{"passphrase":"` + testPassphrase + `"}`
	recorder := send(t, engine, http.MethodPost, VaultUnlockPath, body,
		map[string]string{handoff.HeaderName: cliSecret})
	if recorder.Code != http.StatusNoContent {
		t.Fatalf("unlock = %d: %s", recorder.Code, recorder.Body.String())
	}
	if !vault.Unlocked() {
		t.Fatal("the vault stayed locked")
	}
}

// 間違いは拒む。どう間違っていたかは言わない。
func TestUnlockRefusesTheWrongPassphrase(t *testing.T) {
	const cliSecret = "the secret for this run"
	home := t.TempDir()
	if err := os.MkdirAll(filepath.Join(home, ".ssh"), 0o700); err != nil {
		t.Fatal(err)
	}
	workspace, err := storage.NewWorkspace(storage.OSFileSystem{}, home)
	if err != nil {
		t.Fatal(err)
	}
	vault := secret.NewService(workspace, storage.NewManager(workspace, time.Now, rand.Reader), time.Now)
	if err := vault.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}
	vault.Lock()
	engine := connectEngine(t, CLIHandlers{Secret: cliSecret, Vault: vault})

	recorder := send(t, engine, http.MethodPost, VaultUnlockPath, `{"passphrase":"wrong"}`,
		map[string]string{handoff.HeaderName: cliSecret})
	if recorder.Code != http.StatusUnauthorized || vault.Unlocked() {
		t.Fatalf("unlock = %d, unlocked = %v", recorder.Code, vault.Unlocked())
	}
}

// handoff のシークレットを持たないものには応答しない。
func TestUnlockRefusesWithoutTheSecret(t *testing.T) {
	engine := connectEngine(t, CLIHandlers{Secret: "the secret for this run"})
	if recorder := send(t, engine, http.MethodPost, VaultUnlockPath, `{"passphrase":"anything"}`, nil); recorder.Code != http.StatusUnauthorized {
		t.Fatalf("unlock = %d, want 401", recorder.Code)
	}
}

// 鍵のパスフレーズも、連鎖ぶん返る。
//
// ProxyJump の手前に立つホストは、それ自身が alias であり、そこにも別の鍵が
// 指定されうる。行き先のぶんだけを渡していた間、手前で止まる接続はそのたびに
// 手入力を求めていた。アカウントパスワードの側は最初から連鎖ぶんを渡している。
func TestKeyPassphrasesTravelForEveryHopOfTheConnection(t *testing.T) {
	const cliSecret = "the secret for this run"
	home := t.TempDir()
	if err := os.MkdirAll(filepath.Join(home, ".ssh"), 0o700); err != nil {
		t.Fatal(err)
	}
	workspace, err := storage.NewWorkspace(storage.OSFileSystem{}, home)
	if err != nil {
		t.Fatal(err)
	}
	vault := secret.NewService(workspace, storage.NewManager(workspace, time.Now, rand.Reader), time.Now)
	if err := vault.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}
	for path, phrase := range map[string]string{"id_edge": "edge-phrase", "id_target": "target-phrase"} {
		if err := vault.SetCredential(secret.KindKeyPassphrase, path+"-name", phrase); err != nil {
			t.Fatal(err)
		}
		if err := vault.AssignCredential(secret.KindKeyPassphrase, path, path+"-name"); err != nil {
			t.Fatal(err)
		}
	}

	engine := connectEngine(t, CLIHandlers{
		Secret: cliSecret, Vault: vault,
		Aliases: func(alias string) []string { return []string{"edge", alias} },
		WorkspaceKeys: func(alias string) ([]string, error) {
			return map[string][]string{"edge": {"id_edge"}, "target": {"id_target"}}[alias], nil
		},
	})
	recorder := send(t, engine, http.MethodPost, ConnectPath, `{"alias":"target"}`,
		map[string]string{handoff.HeaderName: cliSecret})
	if recorder.Code != http.StatusOK {
		t.Fatalf("connect = %d: %s", recorder.Code, recorder.Body.String())
	}
	var answer connectResponse
	if err := json.Unmarshal(recorder.Body.Bytes(), &answer); err != nil {
		t.Fatal(err)
	}
	if answer.Passphrases["id_edge"] != "edge-phrase" {
		t.Errorf("the jump host's key passphrase did not travel: %+v", answer)
	}
	if answer.Passphrases["id_target"] != "target-phrase" {
		t.Errorf("the destination's key passphrase did not travel: %+v", answer)
	}
}

// CLI はシークレットを送る前に、この engine が handoff のシークレットを持つことを確かめる。
// 答えは challenge ごとに違い、シークレットそのものは含まない。
func TestTheChallengeProvesTheHandoffSecretWithoutRevealingIt(t *testing.T) {
	const cliSecret = "the secret for this run"
	engine := connectEngine(t, CLIHandlers{Secret: cliSecret})
	challenge, err := handoff.MintChallenge(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	recorder := send(t, engine, http.MethodGet, ChallengePath, "", map[string]string{handoff.ChallengeHeader: challenge})
	if recorder.Code != http.StatusNoContent {
		t.Fatalf("status = %d: %s", recorder.Code, recorder.Body.String())
	}
	proof := recorder.Header().Get(handoff.ProofHeader)
	if !handoff.VerifyProof(cliSecret, challenge, proof) {
		t.Fatalf("proof %q does not verify", proof)
	}
	if strings.Contains(proof, cliSecret) || recorder.Body.Len() != 0 {
		t.Fatal("the answer carried the secret itself")
	}
	for name, headers := range map[string]map[string]string{
		"no challenge":        {},
		"malformed challenge": {handoff.ChallengeHeader: "short"},
	} {
		if refused := send(t, engine, http.MethodGet, ChallengePath, "", headers); refused.Code != http.StatusBadRequest {
			t.Fatalf("%s: status = %d", name, refused.Code)
		}
	}
	// handoff を書けなかった engine はシークレットを持たないので、何も証明しない。
	unproven := connectEngine(t, CLIHandlers{})
	if refused := send(t, unproven, http.MethodGet, ChallengePath, "", map[string]string{handoff.ChallengeHeader: challenge}); refused.Code != http.StatusBadRequest {
		t.Fatalf("an engine without a secret answered: %d", refused.Code)
	}
}
