package httpserver

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"

	"sshc/internal/application"
	"sshc/internal/secret"
	"sshc/internal/secret/secrettest"
	"sshc/internal/storage"
)

// newRoutedHarness は、bastion のパスワードを、今の行き先に結び付けて保存した harness を作る。
func newRoutedHarness(t *testing.T) *testHarness {
	t.Helper()
	harness := newConfigHarness(t)
	transactions := storage.NewManager(harness.workspace, time.Now, bytes.NewReader(bytes.Repeat([]byte{0x45}, 4096)))
	secrets := secret.NewService(harness.workspace, transactions, time.Now)
	if err := secrets.Initialise(testPassphrase); err != nil {
		t.Fatal(err)
	}
	harness.service.SetVault(secrets)
	harness.service.SetStartupSnippets(application.NoStartupSnippets{})
	binding, err := harness.service.PasswordBinding("bastion")
	if err != nil {
		t.Fatal(err)
	}
	if err := secrettest.StoreDedicatedPassword(secrets, transactions, secrettest.DedicatedPassword{
		Alias: "bastion", Password: "hunter2", Binding: binding,
	}); err != nil {
		t.Fatal(err)
	}
	return harness
}

func movedDestination(answer any) map[string]any {
	request := map[string]any{
		"kind": "file_raw", "path": "config", "base": handlerConfig,
		"raw": strings.Replace(handlerConfig, "HostName ", "HostName moved-", 1),
	}
	if answer != nil {
		request["authenticationRoutes"] = answer
	}
	return request
}

func TestSaveAnswers409WithTheListOfMovedDestinationsUntilItIsAnswered(t *testing.T) {
	harness := newRoutedHarness(t)

	refused := harness.call(t, http.MethodPost, "/api/v1/config/save", movedDestination(nil), true, true)

	var problem problemPayload
	if err := json.Unmarshal(refused.Body.Bytes(), &problem); err != nil {
		t.Fatal(err)
	}
	if refused.Code != http.StatusConflict || problem.Code != "authentication_routes_changed" || problem.AuthenticationRoutes == nil {
		t.Fatalf("save = %d %s, want 409 with the list", refused.Code, refused.Body.String())
	}
	listed := problem.AuthenticationRoutes
	if len(listed.Connections) != 1 || listed.Connections[0].Alias != "bastion" {
		t.Errorf("listed connections = %#v, want bastion", listed.Connections)
	}
	if strings.Contains(refused.Body.String(), "hunter2") {
		t.Error("the list carries the saved password")
	}
	answered := harness.call(t, http.MethodPost, "/api/v1/config/save",
		movedDestination(map[string]any{"answer": "keep", "digest": listed.Digest}), true, true)
	if answered.Code != http.StatusOK {
		t.Errorf("save with the answer = %d %s, want 200", answered.Code, answered.Body.String())
	}
}

// newRelayedHarness は、bastion が、設定に無い名前の relay を踏み台にし、その行き先にパスワードを結び付けた harness を
// 作る。
func newRelayedHarness(t *testing.T) *testHarness {
	t.Helper()
	harness := newRoutedHarness(t)
	registerConnectionRoutes(harness.echo, ConnectionHandlers{Service: harness.service})
	request := application.EditRequest{
		Kind: application.EditFileRaw, Path: "config", Base: handlerConfig, Raw: handlerConfig + "\tProxyJump relay\n",
	}
	_, err := harness.service.SaveWithSecrets(request)
	var changed *application.AuthenticationRoutesChangedError
	if !errors.As(err, &changed) {
		t.Fatalf("adding the jump host = %v, want AuthenticationRoutesChangedError", err)
	}
	request.AuthenticationRoutes = &application.AuthenticationRouteConfirmation{
		Answer: application.RouteAnswerKeep, Digest: changed.Changes.Digest,
	}
	if _, err := harness.service.SaveWithSecrets(request); err != nil {
		t.Fatal(err)
	}
	return harness
}

// movingRequest は、bastion の行き先を変える要求 1 つである。
type movingRequest struct {
	path string
	body map[string]any
}

// movingRequests は、設定の保存のほかに bastion の行き先を変える要求を並べる。
func movingRequests(t *testing.T, harness *testHarness) map[string]movingRequest {
	t.Helper()
	history, err := harness.service.History()
	if err != nil {
		t.Fatal(err)
	}
	return map[string]movingRequest{
		"接続先の作成": {path: "/api/v1/connections", body: map[string]any{
			"alias": "relay", "hostName": "relay.example", "authentication": map[string]any{"kind": "ask_on_connect"},
		}},
		"履歴の復元": {path: "/api/v1/history/restore", body: map[string]any{
			"transactionId": history[0].ID, "path": "config",
		}},
	}
}

func TestCreatingAndRestoringAnswer409WithTheListUntilItIsAnswered(t *testing.T) {
	for _, name := range []string{"接続先の作成", "履歴の復元"} {
		t.Run(name, func(t *testing.T) {
			harness := newRelayedHarness(t)
			request := movingRequests(t, harness)[name]

			refused := harness.call(t, http.MethodPost, request.path, request.body, true, true)

			var problem problemPayload
			if err := json.Unmarshal(refused.Body.Bytes(), &problem); err != nil {
				t.Fatal(err)
			}
			if refused.Code != http.StatusConflict || problem.Code != "authentication_routes_changed" || problem.AuthenticationRoutes == nil {
				t.Fatalf("%s = %d %s, want 409 with the list", request.path, refused.Code, refused.Body.String())
			}
			request.body["authenticationRoutes"] = map[string]any{"answer": "maybe", "digest": problem.AuthenticationRoutes.Digest}
			if malformed := harness.call(t, http.MethodPost, request.path, request.body, true, true); malformed.Code != http.StatusBadRequest {
				t.Errorf("a malformed answer = %d %s, want 400", malformed.Code, malformed.Body.String())
			}
			request.body["authenticationRoutes"] = map[string]any{"answer": "keep", "digest": problem.AuthenticationRoutes.Digest}
			if answered := harness.call(t, http.MethodPost, request.path, request.body, true, true); answered.Code >= http.StatusBadRequest {
				t.Errorf("the answered request = %d %s", answered.Code, answered.Body.String())
			}
		})
	}
}

func TestSaveRefusesAMalformedAnswer(t *testing.T) {
	harness := newRoutedHarness(t)
	for name, answer := range map[string]any{
		"unknown answer": map[string]any{"answer": "maybe", "digest": strings.Repeat("0", routeDigestLength)},
		"short digest":   map[string]any{"answer": "keep", "digest": "00"},
	} {
		if got := harness.call(t, http.MethodPost, "/api/v1/config/save", movedDestination(answer), true, true).Code; got != http.StatusBadRequest {
			t.Errorf("%s = %d, want 400", name, got)
		}
	}
}
