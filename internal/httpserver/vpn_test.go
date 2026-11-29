package httpserver

import (
	"bytes"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/labstack/echo/v5"

	"sshc/internal/application"
	"sshc/internal/secret"
	"sshc/internal/session"
	"sshc/internal/storage"
	"sshc/internal/vpn"
	"sshc/internal/vpnprofile"
)

const (
	testVPNPrivateKey = "aAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAaAA="
	testVPNPublicKey  = "bBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBbBA="
	vaultPassphrase   = "a vpn handler test passphrase"
)

// vpnServices は、VPN のルートを扱う engine の持ち主である。Docker は使わない。
// ここで確かめるのは、設定とシークレットの扱いと、応答の形だからである。
type vpnServices struct {
	config    *application.Service
	secrets   *secret.Service
	profiles  *vpnprofile.Service
	vpnRoutes *vpn.Manager
}

func newVPNServices(t *testing.T) vpnServices {
	t.Helper()
	home := t.TempDir()
	root := filepath.Join(home, ".ssh")
	if err := os.MkdirAll(root, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "config"), []byte("Host lab\n  HostName 10.9.9.1\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	workspace, err := storage.NewWorkspace(storage.OSFileSystem{}, home)
	if err != nil {
		t.Fatal(err)
	}
	transactions := storage.NewManager(workspace, time.Now, rand.Reader)
	config := application.NewService(workspace, transactions)
	secrets := secret.NewService(workspace, transactions, time.Now)
	if err := secrets.Initialise(vaultPassphrase); err != nil {
		t.Fatal(err)
	}
	vpnRoutes := vpn.New(filepath.Join(root, "sshc", "vpn"), os.Getuid(), nil)
	profiles := vpnprofile.New(vpnprofile.Dependencies{Configuration: config, Vault: secrets, Routes: vpnRoutes})
	return vpnServices{config: config, secrets: secrets, profiles: profiles, vpnRoutes: vpnRoutes}
}

// vpnEngine は、VPN のルートを扱う engine を一台組む。
func vpnEngine(t *testing.T) (*echo.Echo, *secret.Service, *application.Service) {
	t.Helper()
	services := newVPNServices(t)
	engine := echo.New()
	registerVPNRoutes(engine, VPNHandlers{
		Config: services.config, Profiles: services.profiles, VPNRoutes: services.vpnRoutes,
	})
	return engine, services.secrets, services.config
}

// vpnRevealEngine は、シークレットを取り出す確認のトークンまで扱う engine を、New と同じ組み方で組む。
func vpnRevealEngine(t *testing.T) (*echo.Echo, *secret.Service, session.Credentials) {
	t.Helper()
	services := newVPNServices(t)
	manager, bootstrap, err := session.NewManager(bytes.NewReader(bytes.Repeat([]byte{0x76}, 4096)))
	if err != nil {
		t.Fatal(err)
	}
	credentials, _, err := manager.BootstrapForSession(bootstrap, "")
	if err != nil {
		t.Fatal(err)
	}
	engine := echo.New()
	engine.Use((Security{
		ExpectedHost: keyTestHost, ExpectedOrigin: "http://" + keyTestHost, Sessions: manager, Unlocked: alwaysUnlocked,
	}).Middleware)
	registry := actionRegistry{}
	addVPNActions(registry, services.profiles)
	actions := ActionHandlers{Sessions: manager, Kinds: registry}
	registerActionRoutes(engine, actions)
	registerVPNRoutes(engine, VPNHandlers{
		Config: services.config, Profiles: services.profiles, VPNRoutes: services.vpnRoutes, Actions: actions,
	})
	return engine, services.secrets, credentials
}

func decodeProblem(t *testing.T, payload []byte) problemPayload {
	t.Helper()
	var refused problemPayload
	if err := json.Unmarshal(payload, &refused); err != nil {
		t.Fatalf("problem = %s: %v", payload, err)
	}
	return refused
}

// labConfig は、lab のプロファイルの設定ファイルである。
func labConfig() string {
	return "[Interface]\nPrivateKey = " + testVPNPrivateKey + "\nAddress = 10.9.9.2/32\n\n" +
		"[Peer]\nPublicKey = " + testVPNPublicKey + "\nEndpoint = vpn.example.jp:51820\nAllowedIPs = 0.0.0.0/0\n"
}

func labProfileBody(withSecret bool) string {
	body := `{"profile":{"name":"lab","backend":"wireguard","wireguard":{"servers":["vpn.example.jp"]}}`
	if withSecret {
		config, err := json.Marshal(labConfig())
		if err != nil {
			panic(err)
		}
		body += `,"secrets":{"wireguardConfig":` + string(config) + `}`
	}
	return body + "}"
}

func decodeOverview(t *testing.T, payload []byte) VPNOverview {
	t.Helper()
	var overview VPNOverview
	if err := json.Unmarshal(payload, &overview); err != nil {
		t.Fatalf("overview = %s: %v", payload, err)
	}
	return overview
}

// プロファイルを保存し、接続へ結び付け、一覧に現れる。
func TestASavedProfileIsListedWithTheConnectionsThatUseIt(t *testing.T) {
	engine, _, config := vpnEngine(t)

	saved := send(t, engine, http.MethodPost, "/api/v1/vpn/profiles", labProfileBody(true), nil)
	if saved.Code != http.StatusOK {
		t.Fatalf("save = %d: %s", saved.Code, saved.Body.String())
	}
	bound := send(t, engine, http.MethodPut, "/api/v1/vpn/bindings", `{"alias":"lab","profile":"lab"}`, nil)
	if bound.Code != http.StatusOK {
		t.Fatalf("bind = %d: %s", bound.Code, bound.Body.String())
	}

	overview := decodeOverview(t, bound.Body.Bytes())
	if len(overview.Profiles) != 1 {
		t.Fatalf("profiles = %+v", overview.Profiles)
	}
	status := overview.Profiles[0]
	if status.Profile.Name != "lab" || status.Profile.Backend != "wireguard" {
		t.Fatalf("profile = %+v", status.Profile)
	}
	if len(status.Connections) != 1 || status.Connections[0] != "lab" {
		t.Fatalf("connections = %v", status.Connections)
	}
	name, err := config.ConnectionVPN("lab")
	if err != nil || name != "lab" {
		t.Fatalf("ConnectionVPN = %q, %v", name, err)
	}
}

// 確認のトークンを添えた取り出しのほかは、応答にもログにも秘密鍵は現れない。
func TestNoVPNRouteEverReturnsTheStoredSecret(t *testing.T) {
	engine, secrets, _ := vpnEngine(t)
	if body := send(t, engine, http.MethodPost, "/api/v1/vpn/profiles", labProfileBody(true), nil); body.Code != http.StatusOK {
		t.Fatalf("save = %d: %s", body.Code, body.Body.String())
	}

	for _, route := range []struct {
		method, path, body string
	}{
		{http.MethodGet, "/api/v1/vpn", ""},
		{http.MethodPut, "/api/v1/vpn/profiles/lab", labProfileBody(false)},
		{http.MethodPut, "/api/v1/vpn/bindings", `{"alias":"lab","profile":"lab"}`},
		{http.MethodPost, "/api/v1/vpn/profiles/lab/reveal", ""},
	} {
		answer := send(t, engine, route.method, route.path, route.body, nil)
		if strings.Contains(answer.Body.String(), testVPNPrivateKey) {
			t.Fatalf("%s %s returned the private key: %s", route.method, route.path, answer.Body.String())
		}
	}

	// 設定だけを保存し直しても、シークレットは残る。
	stored, err := secrets.VPNSecrets("lab")
	if err != nil || !strings.Contains(stored, testVPNPrivateKey) {
		t.Fatalf("VPNSecrets = %q, %v", stored, err)
	}
}

// プロファイルを消すと、それを指していた接続の紐付けとシークレットも消える。
func TestRemovingAProfileClearsItsBindingsAndSecrets(t *testing.T) {
	engine, secrets, config := vpnEngine(t)
	send(t, engine, http.MethodPost, "/api/v1/vpn/profiles", labProfileBody(true), nil)
	send(t, engine, http.MethodPut, "/api/v1/vpn/bindings", `{"alias":"lab","profile":"lab"}`, nil)

	removed := send(t, engine, http.MethodDelete, "/api/v1/vpn/profiles/lab", "", nil)

	if removed.Code != http.StatusOK {
		t.Fatalf("delete = %d: %s", removed.Code, removed.Body.String())
	}
	if overview := decodeOverview(t, removed.Body.Bytes()); len(overview.Profiles) != 0 {
		t.Fatalf("profiles after delete = %+v", overview.Profiles)
	}
	name, err := config.ConnectionVPN("lab")
	if err != nil || name != "" {
		t.Fatalf("消えたプロファイルを指したままの接続が残った: %q, %v", name, err)
	}
	if _, err := secrets.VPNSecrets("lab"); err == nil {
		t.Fatal("秘密が残った")
	}
}

// ルートを作れない指定は、保存の時点で断る。
func TestAProfileThatCannotBecomeARouteIsRefused(t *testing.T) {
	engine, _, _ := vpnEngine(t)
	body := strings.Replace(labProfileBody(true), `"backend":"wireguard",`, `"backend":"wireguard","dns":["dns.example.jp"],`, 1)

	refused := send(t, engine, http.MethodPost, "/api/v1/vpn/profiles", body, nil)

	if refused.Code != http.StatusBadRequest {
		t.Fatalf("save = %d: %s", refused.Code, refused.Body.String())
	}
	want := problemPayload{Code: "vpn_profile_invalid", Message: "request rejected", Field: "dns", Reason: "not_ipv4"}
	if got := decodeProblem(t, refused.Body.Bytes()); got.Code != want.Code || got.Field != want.Field || got.Reason != want.Reason {
		t.Fatalf("problem = %+v, want %+v", got, want)
	}
}

// 無いプロファイルへ接続を結び付けない。
func TestBindingToAnUnknownProfileIsRefused(t *testing.T) {
	engine, _, _ := vpnEngine(t)

	refused := send(t, engine, http.MethodPut, "/api/v1/vpn/bindings", `{"alias":"lab","profile":"absent"}`, nil)

	if refused.Code != http.StatusNotFound || !strings.Contains(refused.Body.String(), "vpn_profile_unknown") {
		t.Fatalf("bind = %d: %s", refused.Code, refused.Body.String())
	}
}

// 改名すると、設定・シークレット・接続の紐付けが揃って新しい名前へ移る。
func TestRenamingAProfileCarriesItsSecretsAndBindings(t *testing.T) {
	engine, secrets, config := vpnEngine(t)
	send(t, engine, http.MethodPost, "/api/v1/vpn/profiles", labProfileBody(true), nil)
	send(t, engine, http.MethodPut, "/api/v1/vpn/bindings", `{"alias":"lab","profile":"lab"}`, nil)

	renamed := send(t, engine, http.MethodPost, "/api/v1/vpn/profiles/lab/rename", `{"name":"tains"}`, nil)

	if renamed.Code != http.StatusOK {
		t.Fatalf("rename = %d: %s", renamed.Code, renamed.Body.String())
	}
	overview := decodeOverview(t, renamed.Body.Bytes())
	if len(overview.Profiles) != 1 || overview.Profiles[0].Profile.Name != "tains" {
		t.Fatalf("profiles = %+v", overview.Profiles)
	}
	if connections := overview.Profiles[0].Connections; len(connections) != 1 || connections[0] != "lab" {
		t.Fatalf("connections = %v", connections)
	}
	name, err := config.ConnectionVPN("lab")
	if err != nil || name != "tains" {
		t.Fatalf("古い名前を指したままの接続が残った: %q, %v", name, err)
	}
	stored, err := secrets.VPNSecrets("tains")
	if err != nil || !strings.Contains(stored, testVPNPrivateKey) {
		t.Fatalf("VPNSecrets(tains) = %q, %v", stored, err)
	}
	if _, err := secrets.VPNSecrets("lab"); err == nil {
		t.Fatal("古い名前の秘密が残った")
	}
}

// browserEncoded は、画面が名前をパスに入れる書き方（encodeURIComponent）の写しである。
// `&` は逃がし、`(` と `)` は逃がさない。
func browserEncoded(name string) string {
	return strings.NewReplacer("+", "%20", "%28", "(", "%29", ")").Replace(url.QueryEscape(name))
}

// 空白・日本語・記号を含む名前も、画面（encodeURIComponent）と CLI（url.PathEscape）の
// どちらの書き方で送ったパスからも、同じプロファイルに届く。
func TestAProfileNamedWithSpacesAndSymbolsIsReachedFromEitherClient(t *testing.T) {
	engine, secrets, _ := vpnEngine(t)
	name := "研究室 VPN (本郷)&1"
	created := send(t, engine, http.MethodPost, "/api/v1/vpn/profiles",
		strings.ReplaceAll(labProfileBody(true), `"lab"`, `"`+name+`"`), nil)
	if created.Code != http.StatusOK {
		t.Fatalf("create = %d: %s", created.Code, created.Body.String())
	}

	updated := send(t, engine, http.MethodPut, "/api/v1/vpn/profiles/"+browserEncoded(name),
		strings.ReplaceAll(labProfileBody(false), `"lab"`, `"`+name+`"`), nil)
	if updated.Code != http.StatusOK {
		t.Fatalf("画面からの更新 = %d: %s", updated.Code, updated.Body.String())
	}
	renamed := send(t, engine, http.MethodPost, "/api/v1/vpn/profiles/"+url.PathEscape(name)+"/rename",
		`{"name":"研究室, 別館"}`, nil)
	if renamed.Code != http.StatusOK {
		t.Fatalf("CLI からの改名 = %d: %s", renamed.Code, renamed.Body.String())
	}
	if _, err := secrets.VPNSecrets("研究室, 別館"); err != nil {
		t.Fatalf("改名した名前のシークレット = %v", err)
	}
	removed := send(t, engine, http.MethodDelete, "/api/v1/vpn/profiles/"+browserEncoded("研究室, 別館"), "", nil)
	if removed.Code != http.StatusOK || len(decodeOverview(t, removed.Body.Bytes()).Profiles) != 0 {
		t.Fatalf("画面からの削除 = %d: %s", removed.Code, removed.Body.String())
	}
}

// すでにある名前へは改名しない。
func TestRenamingOntoAnExistingProfileIsRefused(t *testing.T) {
	engine, _, _ := vpnEngine(t)
	send(t, engine, http.MethodPost, "/api/v1/vpn/profiles", labProfileBody(true), nil)
	send(t, engine, http.MethodPost, "/api/v1/vpn/profiles",
		strings.ReplaceAll(labProfileBody(true), `"lab"`, `"office"`), nil)

	refused := send(t, engine, http.MethodPost, "/api/v1/vpn/profiles/lab/rename", `{"name":"office"}`, nil)

	if refused.Code != http.StatusConflict || !strings.Contains(refused.Body.String(), "vpn_profile_exists") {
		t.Fatalf("rename = %d: %s", refused.Code, refused.Body.String())
	}
}

// openconnect のプロファイルも、設定は metadata へ、パスワードは Vault へ入る。
func TestAnOpenConnectProfileKeepsItsPasswordOutOfEveryResponse(t *testing.T) {
	engine, secrets, _ := vpnEngine(t)
	const password = "an openconnect password"
	body := `{"profile":{"name":"office","backend":"openconnect",` +
		`"openconnect":{"server":"vpn.example.jp","username":"fixture","protocol":"anyconnect"}},` +
		`"secrets":{"openconnectPassword":"` + password + `"}}`

	saved := send(t, engine, http.MethodPost, "/api/v1/vpn/profiles", body, nil)

	if saved.Code != http.StatusOK {
		t.Fatalf("save = %d: %s", saved.Code, saved.Body.String())
	}
	if strings.Contains(saved.Body.String(), password) {
		t.Fatalf("応答にパスワードが現れた: %s", saved.Body.String())
	}
	overview := decodeOverview(t, saved.Body.Bytes())
	if len(overview.Profiles) != 1 || overview.Profiles[0].Profile.OpenConnect == nil ||
		overview.Profiles[0].Profile.OpenConnect.Username != "fixture" {
		t.Fatalf("profiles = %+v", overview.Profiles)
	}
	stored, err := secrets.VPNSecrets("office")
	if err != nil || !strings.Contains(stored, password) {
		t.Fatalf("VPNSecrets = %q, %v", stored, err)
	}
}

// TOTPのシークレットも、応答には現れない。
func TestTheSecondFactorSeedNeverLeavesTheVault(t *testing.T) {
	engine, secrets, _ := vpnEngine(t)
	const seed = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"
	body := `{"profile":{"name":"office","backend":"openconnect",` +
		`"openconnect":{"server":"vpn.example.jp","username":"fixture","secondFactor":"totp"}},` +
		`"secrets":{"openconnectPassword":"a password","openconnectTotpSecret":"` + seed + `"}}`

	saved := send(t, engine, http.MethodPost, "/api/v1/vpn/profiles", body, nil)
	listed := send(t, engine, http.MethodGet, "/api/v1/vpn", "", nil)

	if saved.Code != http.StatusOK {
		t.Fatalf("save = %d: %s", saved.Code, saved.Body.String())
	}
	for _, answer := range []string{saved.Body.String(), listed.Body.String()} {
		if strings.Contains(answer, seed) {
			t.Fatalf("応答にTOTPのシークレットが現れた: %s", answer)
		}
	}
	stored, err := secrets.VPNSecrets("office")
	if err != nil || !strings.Contains(stored, seed) {
		t.Fatalf("VPNSecrets = %q, %v", stored, err)
	}
}

// 無いプロファイルのログは無い。
func TestLogsForAnUnknownProfileAreRefused(t *testing.T) {
	engine, _, _ := vpnEngine(t)

	refused := send(t, engine, http.MethodGet, "/api/v1/vpn/profiles/absent/logs", "", nil)

	if refused.Code != http.StatusNotFound || !strings.Contains(refused.Body.String(), "vpn_profile_unknown") {
		t.Fatalf("logs = %d: %s", refused.Code, refused.Body.String())
	}
}

// 同じ名前のプロファイルは作らない。上書きは更新の役目である。
func TestCreatingAProfileTwiceIsRefused(t *testing.T) {
	engine, _, _ := vpnEngine(t)
	send(t, engine, http.MethodPost, "/api/v1/vpn/profiles", labProfileBody(true), nil)

	refused := send(t, engine, http.MethodPost, "/api/v1/vpn/profiles", labProfileBody(true), nil)

	if refused.Code != http.StatusConflict || decodeProblem(t, refused.Body.Bytes()).Code != "vpn_profile_exists" {
		t.Fatalf("create twice = %d: %s", refused.Code, refused.Body.String())
	}
}

// 無いプロファイルは更新しない。作成は作成の役目である。
func TestUpdatingAnUnknownProfileIsRefused(t *testing.T) {
	engine, _, _ := vpnEngine(t)

	refused := send(t, engine, http.MethodPut, "/api/v1/vpn/profiles/lab", labProfileBody(true), nil)

	if refused.Code != http.StatusNotFound || decodeProblem(t, refused.Body.Bytes()).Code != "vpn_profile_unknown" {
		t.Fatalf("update = %d: %s", refused.Code, refused.Body.String())
	}
}

// 項目の誤りは、項目の JSON パスと理由の語と上限を返す。
func TestARefusedFieldCarriesItsPathReasonAndLimit(t *testing.T) {
	engine, _, _ := vpnEngine(t)
	body := strings.Replace(labProfileBody(true), `"backend":"wireguard",`,
		`"backend":"wireguard","dns":["10.9.9.53","10.9.9.54","10.9.9.55","10.9.9.56"],`, 1)

	refused := send(t, engine, http.MethodPost, "/api/v1/vpn/profiles", body, nil)

	got := decodeProblem(t, refused.Body.Bytes())
	if refused.Code != http.StatusBadRequest || got.Code != "vpn_profile_invalid" ||
		got.Field != "dns" || got.Reason != "too_many" || got.Limit != 3 {
		t.Fatalf("create = %d: %+v", refused.Code, got)
	}
}

// 作成に要るシークレットが無ければ、どのシークレットが無いかを返し、何も作らない。
func TestCreatingWithoutTheRequiredSecretNamesTheMissingSecret(t *testing.T) {
	engine, _, config := vpnEngine(t)

	refused := send(t, engine, http.MethodPost, "/api/v1/vpn/profiles", labProfileBody(false), nil)

	got := decodeProblem(t, refused.Body.Bytes())
	if refused.Code != http.StatusConflict || got.Code != "vpn_secrets_missing" ||
		got.Field != "secrets."+vpn.SecretKeyWireGuardConfig || got.Reason != "required" {
		t.Fatalf("create = %d: %+v", refused.Code, got)
	}
	if profiles, err := config.VPNProfiles(); err != nil || len(profiles) != 0 {
		t.Fatalf("断ったのにプロファイルが残った: %+v, %v", profiles, err)
	}
}

// Vault がロック中なら削除を断り、設定もシークレットも残す。
func TestRemovingAProfileWhileTheVaultIsLockedChangesNothing(t *testing.T) {
	engine, secrets, config := vpnEngine(t)
	send(t, engine, http.MethodPost, "/api/v1/vpn/profiles", labProfileBody(true), nil)
	secrets.Lock()

	refused := send(t, engine, http.MethodDelete, "/api/v1/vpn/profiles/lab", "", nil)

	if refused.Code != http.StatusConflict || decodeProblem(t, refused.Body.Bytes()).Code != "vault_locked" {
		t.Fatalf("delete = %d: %s", refused.Code, refused.Body.String())
	}
	if profiles, err := config.VPNProfiles(); err != nil || len(profiles) != 1 {
		t.Fatalf("profiles = %+v, %v", profiles, err)
	}
}

// 対応表で見分ける拒否は、決まったコードと理由の語を返す。
func TestVPNRefusalsCarryTheirCodes(t *testing.T) {
	for _, test := range []struct {
		name   string
		err    error
		status int
		want   problemPayload
	}{
		{
			name: "接続先の形", err: &vpn.DestinationError{Address: "db:22", Reason: vpn.ReasonNameNeedsDNS},
			status: http.StatusBadRequest, want: problemPayload{Code: "vpn_destination_invalid", Reason: "name_needs_dns"},
		},
		{
			name: "Dockerが起動していない", err: fmt.Errorf("%w: cannot connect", vpn.ErrDockerNotRunning),
			status: http.StatusConflict, want: problemPayload{Code: "vpn_docker_not_running"},
		},
		{
			name: "ソケットのパスが長すぎる", err: fmt.Errorf("%w: 106 > 103", vpn.ErrSocketPath),
			status: http.StatusConflict, want: problemPayload{Code: "vpn_socket_path_too_long"},
		},
		{
			name: "経路を用意できなかった", err: &vpn.RouteFailure{Profile: "lab", Reason: vpn.FailureHandshakeTimeout},
			status: http.StatusConflict, want: problemPayload{Code: "vpn_route_failed", Reason: "handshake_timeout"},
		},
		{
			name: "同じ名前がある", err: fmt.Errorf("%w: lab", application.ErrVPNProfileExists),
			status: http.StatusConflict, want: problemPayload{Code: "vpn_profile_exists"},
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			engine := echo.New()
			engine.GET("/refusal", func(c *echo.Context) error { return vpnProblem(c, test.err) })

			answer := send(t, engine, http.MethodGet, "/refusal", "", nil)

			got := decodeProblem(t, answer.Body.Bytes())
			if answer.Code != test.status || got.Code != test.want.Code || got.Reason != test.want.Reason {
				t.Fatalf("problem = %d %+v, want %d %+v", answer.Code, got, test.status, test.want)
			}
		})
	}
}

// waitForRoutes=false なら、ルートの状態を docker から読むのを待たずに答える。まだ
// 確かめていなければ checking を付ける。付けなければ待って確かめ、確かめた状態は
// しばらく使い回す。
func TestTheOverviewCanAnswerBeforeTheRoutesAreChecked(t *testing.T) {
	engine, _, _ := vpnEngine(t)

	early := send(t, engine, http.MethodGet, "/api/v1/vpn?waitForRoutes=false", "", nil)
	if early.Code != http.StatusOK || !decodeOverview(t, early.Body.Bytes()).Checking {
		t.Fatalf("確かめる前の一覧 = %d: %s", early.Code, early.Body.String())
	}
	waited := send(t, engine, http.MethodGet, "/api/v1/vpn", "", nil)
	if waited.Code != http.StatusOK || decodeOverview(t, waited.Body.Bytes()).Checking {
		t.Fatalf("待って確かめた一覧 = %d: %s", waited.Code, waited.Body.String())
	}
	again := send(t, engine, http.MethodGet, "/api/v1/vpn?waitForRoutes=false", "", nil)
	if again.Code != http.StatusOK || decodeOverview(t, again.Body.Bytes()).Checking {
		t.Fatalf("確かめたあとの一覧 = %d: %s", again.Code, again.Body.String())
	}
	if refused := send(t, engine, http.MethodGet, "/api/v1/vpn?waitForRoutes=soon", "", nil); refused.Code != http.StatusBadRequest {
		t.Fatalf("waitForRoutes=soon = %d", refused.Code)
	}
}

// 保存済みのシークレットは、確認のトークンを添えたときだけ取り出せる。応答は残さない。トークンは
// 一度しか使えず、別のプロファイルのトークンでは取り出せない。
func TestRevealingVPNSecretsRequiresAOneTimeTokenAndIsNeverCached(t *testing.T) {
	engine, _, credentials := vpnRevealEngine(t)
	for _, body := range []string{labProfileBody(true), strings.ReplaceAll(labProfileBody(true), `"lab"`, `"office"`)} {
		if saved := sendKeyRequest(t, engine, credentials, http.MethodPost, "/api/v1/vpn/profiles", []byte(body), ""); saved.Code != http.StatusOK {
			t.Fatalf("save = %d: %s", saved.Code, saved.Body.String())
		}
	}
	path := "/api/v1/vpn/profiles/lab/reveal"

	withoutToken := sendKeyRequest(t, engine, credentials, http.MethodPost, path, nil, "")
	if withoutToken.Code != http.StatusForbidden || decodeProblem(t, withoutToken.Body.Bytes()).Code != "action_token_required" {
		t.Fatalf("reveal without token = %d: %s", withoutToken.Code, withoutToken.Body.String())
	}
	otherToken := issueToken(t, engine, credentials, session.ActionRevealVPNSecrets, "office")
	if got := sendKeyRequest(t, engine, credentials, http.MethodPost, path, nil, otherToken).Code; got != http.StatusForbidden {
		t.Fatalf("reveal with another profile's token = %d", got)
	}
	token := issueToken(t, engine, credentials, session.ActionRevealVPNSecrets, "lab")
	response := sendKeyRequest(t, engine, credentials, http.MethodPost, path, nil, token)
	if response.Code != http.StatusOK {
		t.Fatalf("reveal = %d: %s", response.Code, response.Body.String())
	}
	if got := response.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("Cache-Control = %q", got)
	}
	var revealed vpn.SecretsDocument
	if err := json.Unmarshal(response.Body.Bytes(), &revealed); err != nil {
		t.Fatal(err)
	}
	if revealed != (vpn.SecretsDocument{WireGuardConfig: labConfig()}) {
		t.Fatalf("revealed = %+v", revealed)
	}
	if got := sendKeyRequest(t, engine, credentials, http.MethodPost, path, nil, token).Code; got != http.StatusForbidden {
		t.Fatalf("replayed token = %d", got)
	}
}

// Vault がロック中なら、ほかの取り出しと同じく vault_locked で断る。トークンも発行しない。
func TestRevealingVPNSecretsIsRefusedWhileTheVaultIsLocked(t *testing.T) {
	engine, secrets, credentials := vpnRevealEngine(t)
	body := []byte(labProfileBody(true))
	if saved := sendKeyRequest(t, engine, credentials, http.MethodPost, "/api/v1/vpn/profiles", body, ""); saved.Code != http.StatusOK {
		t.Fatalf("save = %d: %s", saved.Code, saved.Body.String())
	}
	token := issueToken(t, engine, credentials, session.ActionRevealVPNSecrets, "lab")
	secrets.Lock()

	response := sendKeyRequest(t, engine, credentials, http.MethodPost, "/api/v1/vpn/profiles/lab/reveal", nil, token)

	if response.Code != http.StatusConflict || decodeProblem(t, response.Body.Bytes()).Code != "vault_locked" {
		t.Fatalf("reveal = %d: %s", response.Code, response.Body.String())
	}
	if strings.Contains(response.Body.String(), testVPNPrivateKey) {
		t.Fatalf("断った応答に秘密鍵が現れた: %s", response.Body.String())
	}
	request, err := json.Marshal(map[string]string{"kind": session.ActionRevealVPNSecrets, "target": "lab"})
	if err != nil {
		t.Fatal(err)
	}
	issued := sendKeyRequest(t, engine, credentials, http.MethodPost, "/api/v1/actions", request, "")
	if issued.Code != http.StatusConflict || decodeProblem(t, issued.Body.Bytes()).Code != "vault_locked" {
		t.Fatalf("issue action = %d: %s", issued.Code, issued.Body.String())
	}
}
