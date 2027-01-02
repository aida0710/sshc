//go:build unix

package httpserver

import (
	"net/http"
	"os"
	"path/filepath"
	"testing"

	"sshc/internal/api"
)

// 権限の無いファイルやフォルダで片付けられなかったときは、どの片付け方でも、直し方の分かる code で答える。
func TestRecoveriesTheOperatingSystemRefusedSayThatAccessWasDenied(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root writes without permission")
	}
	const denied = "recovery_storage_permission_denied"
	harness := newConfigHarness(t)
	leaveInterruptedChange(t, harness.workspace.Home())
	pending, err := harness.service.Pending()
	if err != nil || len(pending) != 1 {
		t.Fatalf("Pending = %#v, %v", pending, err)
	}
	identifier := pending[0].ID
	refused := func(name, path string, body any) {
		t.Helper()
		response := harness.call(t, http.MethodPost, path, body, true, true)
		if code := problemCode(t, response.Body.Bytes()); response.Code != http.StatusInternalServerError || code != denied {
			t.Errorf("%s = %d %q, want 500 %q", name, response.Code, code, denied)
		}
	}

	// 対象のフォルダに書けない。
	if err := os.Chmod(harness.root, 0o500); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(harness.root, 0o700) })
	for _, action := range []string{"complete", "rollback"} {
		refused(action, "/api/v1/history/recover", api.RecoverRequest{TransactionId: identifier, Action: action})
	}
	if err := os.Chmod(harness.root, 0o700); err != nil {
		t.Fatal(err)
	}

	// 対象のファイルを読めない。
	if err := os.Chmod(filepath.Join(harness.root, "20-mirage.conf"), 0); err != nil {
		t.Fatal(err)
	}
	refused("discard", "/api/v1/history/discard", api.DiscardPendingRequest{TransactionId: identifier})
}
