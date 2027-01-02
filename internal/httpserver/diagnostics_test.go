package httpserver

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/labstack/echo/v5"

	"sshc/internal/api"
	"sshc/internal/diagnostics"
	"sshc/internal/effective"
	"sshc/internal/session"
	"sshc/internal/sshclient"
	"sshc/internal/storage"
)

type dialerStub func(ctx context.Context, network, address string) (net.Conn, error)

func (dial dialerStub) DialContext(ctx context.Context, network, address string) (net.Conn, error) {
	return dial(ctx, network, address)
}

const diagnosticsConfig = "Host bastion\n\tHostName 203.0.113.10\n\tUser ops\n\tPort 2222\n" +
	"\nHost risky\n\tProxyCommand /usr/bin/nc %h %p\n"

func newDiagnosticsServer(t *testing.T) (*echo.Echo, session.Credentials, *recordingProbe, *diagnostics.Service) {
	t.Helper()

	home := t.TempDir()
	root := filepath.Join(home, ".ssh")
	if err := os.MkdirAll(root, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "config"), []byte(diagnosticsConfig), 0o600); err != nil {
		t.Fatal(err)
	}
	workspace, err := storage.NewWorkspace(storage.OSFileSystem{}, home)
	if err != nil {
		t.Fatal(err)
	}

	// 認証の継ぎ目を記録係で置き換える。この検査はネットワークへ出ない。
	// 本物のハンドシェイクを見るのは internal/sshclient の側である。
	probe := &recordingProbe{}
	service := diagnostics.NewService(workspace, probe.dial, effective.LocalFacts{})
	service.Reachability = diagnostics.Reachability{
		Dialer: dialerStub(func(context.Context, string, string) (net.Conn, error) {
			return nil, net.UnknownNetworkError("unreachable in test")
		}),
	}

	manager, bootstrap, err := session.NewManager(bytes.NewReader(bytes.Repeat([]byte{0x3c}, 8192)))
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
	addDiagnosticsActions(registry, service)
	actions := ActionHandlers{Sessions: manager, Kinds: registry}
	registerActionRoutes(engine, actions)
	registerDiagnosticsRoutes(engine, DiagnosticsHandlers{Service: service, Actions: actions})
	return engine, credentials, probe, service
}

// diagnosticsToken は、UI と全く同じ方法でサーバーに確認を求める。
// したがって、トークンが運ぶ evidence はサーバーが導出した evidence である。
func diagnosticsToken(t *testing.T, engine *echo.Echo, credentials session.Credentials, kind, target string) string {
	t.Helper()
	body, err := json.Marshal(api.IssueActionRequest{Kind: kind, Target: target})
	if err != nil {
		t.Fatal(err)
	}
	response := sendKeyRequest(t, engine, credentials, http.MethodPost, "/api/v1/actions", body, "")
	if response.Code != http.StatusCreated {
		t.Fatalf("issue action = %d, want 201: %s", response.Code, response.Body.String())
	}
	var issued api.IssueActionResponse
	if err := json.Unmarshal(response.Body.Bytes(), &issued); err != nil {
		t.Fatal(err)
	}
	return issued.Token
}

// problemCode は problem+json ボディから安定した code を読み取る。これにより、
// テストはどれかが拒否したことだけでなく、どのチェックが拒否したかを表明できる。
func problemCode(t *testing.T, body []byte) string {
	t.Helper()
	var payload api.Problem
	if err := json.Unmarshal(body, &payload); err != nil {
		t.Fatalf("decode problem: %v (%s)", err, body)
	}
	return payload.Code
}

func mustMarshal(t *testing.T, value any) []byte {
	t.Helper()
	encoded, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	return encoded
}

// 設定を読むのに確認は要らない。このルートはもう何も起動しない。
func TestEffectiveEndpointAnswersWithoutStartingAnything(t *testing.T) {
	engine, credentials, _, _ := newDiagnosticsServer(t)

	response := sendKeyRequest(t, engine, credentials, http.MethodPost, "/api/v1/diagnostics/effective",
		mustMarshal(t, api.AliasRequest{Alias: "bastion"}), "")
	if response.Code != http.StatusOK {
		t.Fatalf("effective = %d: %s", response.Code, response.Body.String())
	}

	var payload api.EffectiveResponse
	if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if len(payload.ExecutableDirectives) != 0 {
		t.Errorf("bastion included another host's executable directives = %#v", payload.ExecutableDirectives)
	}
	if len(payload.Sources) == 0 || payload.Sources[0].Path == "" {
		t.Errorf("sources = %#v", payload.Sources)
	}

	risky := sendKeyRequest(t, engine, credentials, http.MethodPost, "/api/v1/diagnostics/effective",
		mustMarshal(t, api.AliasRequest{Alias: "risky"}), "")
	if risky.Code != http.StatusOK {
		t.Fatalf("risky effective = %d: %s", risky.Code, risky.Body.String())
	}
	if err := json.Unmarshal(risky.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if len(payload.ExecutableDirectives) != 1 || payload.ExecutableDirectives[0].Command != "/usr/bin/nc %h %p" {
		t.Errorf("risky executable directives = %#v", payload.ExecutableDirectives)
	}
}

func TestStateChangingDiagnosticsRequireCSRFAndAOneTimeActionToken(t *testing.T) {
	engine, credentials, _, _ := newDiagnosticsServer(t)
	body := mustMarshal(t, api.AliasRequest{Alias: "bastion"})

	noToken := sendKeyRequest(t, engine, credentials, http.MethodPost, "/api/v1/diagnostics/reachability", body, "")
	if noToken.Code != http.StatusForbidden {
		t.Fatalf("missing action token = %d, want 403", noToken.Code)
	}

	wrongToken := sendKeyRequest(t, engine, credentials, http.MethodPost, "/api/v1/diagnostics/reachability",
		body, strings.Repeat("a", 43))
	if wrongToken.Code != http.StatusForbidden {
		t.Fatalf("invalid action token = %d, want 403", wrongToken.Code)
	}

	token := diagnosticsToken(t, engine, credentials, session.ActionReachability, "bastion")
	accepted := sendKeyRequest(t, engine, credentials, http.MethodPost, "/api/v1/diagnostics/reachability", body, token)
	if accepted.Code != http.StatusOK {
		t.Fatalf("reachability = %d: %s", accepted.Code, accepted.Body.String())
	}
	var payload api.ReachabilityResponse
	if err := json.Unmarshal(accepted.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if payload.Address != "203.0.113.10:2222" || payload.Notice == "" {
		t.Errorf("payload = %#v", payload)
	}

	replay := sendKeyRequest(t, engine, credentials, http.MethodPost, "/api/v1/diagnostics/reachability", body, token)
	if replay.Code != http.StatusForbidden {
		t.Fatalf("replayed token = %d, want 403", replay.Code)
	}
}

// VPN の紐付けを読めないことは、接続先が安全でないという理由では返さない。紐付けは
// metadata にあるので、設定を読めないときと同じ config_unreadable で返す。
func TestReachabilityDoesNotBlameTheDestinationWhenTheVPNBindingCannotBeRead(t *testing.T) {
	engine, credentials, _, service := newDiagnosticsServer(t)
	service.VPNBinding = func(string) (string, error) { return "", errors.New("metadata is unreadable") }
	token := diagnosticsToken(t, engine, credentials, session.ActionReachability, "bastion")

	response := sendKeyRequest(t, engine, credentials, http.MethodPost, "/api/v1/diagnostics/reachability",
		mustMarshal(t, api.AliasRequest{Alias: "bastion"}), token)

	if response.Code != http.StatusInternalServerError || problemCode(t, response.Body.Bytes()) != "config_unreadable" {
		t.Fatalf("reachability = %d: %s, want 500 config_unreadable", response.Code, response.Body.String())
	}
}

func TestDiagnosticsRejectAMissingCSRFHeader(t *testing.T) {
	engine, credentials, _, _ := newDiagnosticsServer(t)

	request := httptest.NewRequest(http.MethodPost, "/api/v1/diagnostics/reachability",
		bytes.NewReader(mustMarshal(t, api.AliasRequest{Alias: "bastion"})))
	request.Host = keyTestHost
	request.Header.Set(echo.HeaderContentType, "application/json")
	request.Header.Set(echo.HeaderOrigin, "http://"+keyTestHost)
	request.Header.Set("Sec-Fetch-Site", "same-origin")
	request.AddCookie(&http.Cookie{Name: SessionCookie, Value: credentials.SessionID})

	response := httptest.NewRecorder()
	engine.ServeHTTP(response, request)
	if response.Code != http.StatusForbidden {
		t.Fatalf("missing CSRF = %d, want 403", response.Code)
	}
}

func TestActionTokenIsUselessForAnotherOperationOrTarget(t *testing.T) {
	engine, credentials, _, _ := newDiagnosticsServer(t)

	token := diagnosticsToken(t, engine, credentials, session.ActionReachability, "bastion")
	wrongKind := sendKeyRequest(t, engine, credentials, http.MethodPost, "/api/v1/diagnostics/authentication",
		mustMarshal(t, api.AuthenticationRequest{Alias: "bastion"}), token)
	if wrongKind.Code != http.StatusForbidden {
		t.Fatalf("token used for another kind = %d, want 403", wrongKind.Code)
	}

	other := diagnosticsToken(t, engine, credentials, session.ActionReachability, "risky")
	wrongTarget := sendKeyRequest(t, engine, credentials, http.MethodPost, "/api/v1/diagnostics/reachability",
		mustMarshal(t, api.AliasRequest{Alias: "bastion"}), other)
	if wrongTarget.Code != http.StatusForbidden {
		t.Fatalf("token used for another target = %d, want 403", wrongTarget.Code)
	}
}

func TestDiagnosticsRejectUnsafeAliasesAndOversizedBodies(t *testing.T) {
	engine, credentials, probe, _ := newDiagnosticsServer(t)

	unsafe := sendKeyRequest(t, engine, credentials, http.MethodPost, "/api/v1/diagnostics/effective",
		mustMarshal(t, api.AliasRequest{Alias: "-oProxyCommand=id"}), "")
	if unsafe.Code != http.StatusBadRequest {
		t.Fatalf("unsafe alias = %d, want 400", unsafe.Code)
	}
	if len(probe.calls) != 0 {
		t.Fatal("an unsafe alias reached the network")
	}

	// 上限を超えるボディは、ハンドラが何かをデコードする前に、いまでは
	// Security.Middleware によって拒否される。したがってハンドラの 400 では
	// なく 413 で応答する。このケースが守っている性質は変わらない:
	// リクエストは拒否され、プロセスは起動しない。
	oversized := sendKeyRequest(t, engine, credentials, http.MethodPost, "/api/v1/diagnostics/effective",
		mustMarshal(t, api.AliasRequest{Alias: strings.Repeat("a", maxRequestBody)}), "")
	if oversized.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("oversized body = %d, want %d", oversized.Code, http.StatusRequestEntityTooLarge)
	}
	if !strings.Contains(oversized.Body.String(), "request_body_too_large") {
		t.Fatalf("oversized body = %q, want the request_body_too_large problem code", oversized.Body.String())
	}
	if len(probe.calls) != 0 {
		t.Fatal("an oversized body reached the network")
	}
}

func TestConfigCheckNeedsNoActionTokenAndStartsNoProcess(t *testing.T) {
	engine, credentials, probe, _ := newDiagnosticsServer(t)

	response := sendKeyRequest(t, engine, credentials, http.MethodPost, "/api/v1/diagnostics/config", []byte(`{}`), "")
	if response.Code != http.StatusOK {
		t.Fatalf("config check = %d: %s", response.Code, response.Body.String())
	}
	var payload api.ConfigCheckResponse
	if err := json.Unmarshal(response.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if len(payload.Files) != 1 {
		t.Fatalf("files = %#v", payload.Files)
	}
	if len(probe.calls) != 0 {
		t.Fatal("the configuration check reached the network")
	}
	if got := response.Result().Header.Get("Cache-Control"); got != "no-store" {
		t.Errorf("Cache-Control = %q", got)
	}
}

func TestAuthenticationEndpointRefusesUnacknowledgedExecutableDirectives(t *testing.T) {
	engine, credentials, _, _ := newDiagnosticsServer(t)
	// ProxyCommand を持つ設定は、そもそもこのクライアントが接続を断る。
	// 呼び出し側は、まずその正確なコマンドを承認しなければならない。

	token := diagnosticsToken(t, engine, credentials, session.ActionAuthentication, "risky")
	response := sendKeyRequest(t, engine, credentials, http.MethodPost, "/api/v1/diagnostics/authentication",
		mustMarshal(t, api.AuthenticationRequest{Alias: "risky"}), token)
	if response.Code != http.StatusConflict {
		t.Fatalf("unacknowledged executable directive = %d, want 409: %s", response.Code, response.Body.String())
	}

	acknowledged := diagnosticsToken(t, engine, credentials, session.ActionAuthentication, "risky")
	allowed := sendKeyRequest(t, engine, credentials, http.MethodPost, "/api/v1/diagnostics/authentication",
		mustMarshal(t, api.AuthenticationRequest{Alias: "risky", AcknowledgeExecutable: true}), acknowledged)
	if allowed.Code != http.StatusOK {
		t.Fatalf("acknowledged test = %d: %s", allowed.Code, allowed.Body.String())
	}
}

// 画面の［停止］は、認証テストの要求を中断する。中断が認証テストまで届かないと、VPN ルートの起動と承認を待ち続け、
// 起動の途中のコンテナも残る。
func TestStoppingTheRequestStopsTheAuthenticationTestWithoutLoggingAFailure(t *testing.T) {
	engine, credentials, _, service := newDiagnosticsServer(t)
	var logged bytes.Buffer
	engine.Logger = slog.New(slog.NewTextHandler(&logged, nil))
	waiting, stopped := make(chan struct{}), make(chan struct{})
	service.Authentication.Dial = func(ctx context.Context, _ string) (sshclient.Probe, error) {
		close(waiting)
		<-ctx.Done()
		close(stopped)
		return sshclient.Probe{}, ctx.Err()
	}
	token := diagnosticsToken(t, engine, credentials, session.ActionAuthentication, "bastion")
	server := httptest.NewServer(engine)
	ctx, stop := context.WithCancel(context.Background())
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, server.URL+"/api/v1/diagnostics/authentication",
		bytes.NewReader(mustMarshal(t, api.AuthenticationRequest{Alias: "bastion"})))
	if err != nil {
		t.Fatal(err)
	}
	signAsScreen(request, credentials, token)
	answered := make(chan error, 1)
	go func() {
		response, err := server.Client().Do(request)
		if err == nil {
			_ = response.Body.Close()
		}
		answered <- err
	}()
	<-waiting

	stop()

	<-stopped
	if err := <-answered; !errors.Is(err, context.Canceled) {
		t.Fatalf("the stopped request ended with %v, want the cancellation", err)
	}
	// 処理が終わるのを待ってから、記録を読む。
	server.Close()
	if logged.Len() != 0 {
		t.Errorf("stopping the test was logged as a failure: %s", logged.String())
	}
}

// recordingProbe は、認証の継ぎ目である。何が届いたかを数えるためにある。
type recordingProbe struct {
	calls  []string
	result sshclient.Probe
	err    error
}

func (p *recordingProbe) dial(_ context.Context, alias string) (sshclient.Probe, error) {
	p.calls = append(p.calls, alias)
	if p.err != nil {
		return p.result, p.err
	}
	if p.result.Method == "" {
		return sshclient.Probe{Method: "publickey", Tried: []string{"publickey"}}, nil
	}
	return p.result, nil
}
