package httpserver

import (
	"bytes"
	"encoding/json"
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
