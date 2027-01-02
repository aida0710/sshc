package httpserver

import (
	"crypto/rand"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/labstack/echo/v5"

	"sshc/internal/api"
	"sshc/internal/application"
	"sshc/internal/secret"
	"sshc/internal/storage"
)

var errRenameStopped = errors.New("the process stopped before this rename")

// stoppedRenameFileSystem は、stoppedAt のファイルへの書き込みだけが失敗するファイルシステムである。
type stoppedRenameFileSystem struct {
	storage.FileSystem
	stoppedAt string
}

func (fileSystem *stoppedRenameFileSystem) Rename(oldPath, newPath string) error {
	if newPath == fileSystem.stoppedAt {
		return errRenameStopped
	}
	return fileSystem.FileSystem.Rename(oldPath, newPath)
}

// leaveInterruptedChange は、2 つ目のファイルを書く前に止まった変更を、home の ~/.ssh に残す。
func leaveInterruptedChange(t *testing.T, home string) {
	t.Helper()
	fileSystem := &stoppedRenameFileSystem{FileSystem: storage.OSFileSystem{}}
	workspace, err := storage.NewWorkspace(fileSystem, home)
	if err != nil {
		t.Fatal(err)
	}
	fileSystem.stoppedAt = filepath.Join(workspace.Root(), "20-mirage.conf")
	var changes []storage.Change
	for _, name := range []string{"10-r100.conf", "20-mirage.conf"} {
		path := filepath.Join(workspace.Root(), name)
		before := []byte("Host before\n")
		if err := os.WriteFile(path, before, 0o600); err != nil {
			t.Fatal(err)
		}
		changes = append(changes, storage.Change{
			Path: path, Contents: []byte("Host after\n"),
			Precondition: storage.Precondition{Exists: true, Digest: storage.Digest(before)},
		})
	}
	manager := storage.NewManager(workspace, time.Now, rand.Reader)
	if _, err := manager.Commit(storage.Request{Operation: "config.save", Changes: changes}); !errors.Is(err, errRenameStopped) {
		t.Fatalf("commit = %v, want it to stop at the second file", err)
	}
}

// 中断した変更が残っているときは、待っても保存できない。Vault に書く操作も、内部の欠陥の 500 ではなく、History で
// 復旧すればよいことが伝わる 409 で断る。
func TestVaultWritesAreRefusedAsPendingWhileAChangeIsInterrupted(t *testing.T) {
	home := t.TempDir()
	// Workspace は開いたときに ~/.ssh のシンボリックリンクを解決するので、先に作る。macOS の一時フォルダはリンクの先にある。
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
	leaveInterruptedChange(t, home)
	engine := echo.New()
	registerVaultRoutes(engine, VaultHandlers{Service: vault})
	registerSyncRoutes(engine, SyncHandlers{Vault: vault})

	for _, write := range []struct{ path, body, code string }{
		{"/api/v1/credentials/password/office", `{"secret":"hunter2"}`, "workspace_pending_transaction"},
		{"/api/v1/sync/auto", `{"enabled":true}`, "sync_pending_transaction"},
	} {
		response := send(t, engine, http.MethodPut, write.path, write.body, nil)
		if code := problemCode(t, response.Body.Bytes()); response.Code != http.StatusConflict || code != write.code {
			t.Errorf("PUT %s = %d %q, want 409 %q", write.path, response.Code, code, write.code)
		}
	}
}

// 中断した変更のファイルを外から書き換えると、取り消すことも完了することもできない。内部の欠陥の 500 ではなく、
// 記録を破棄するしかないと画面が分かる 409 で断り、破棄したあとは保存できる。
func TestAnInterruptedChangeWhoseFileWasEditedIsDiscardedAndSavingWorksAgain(t *testing.T) {
	harness := newConfigHarness(t)
	leaveInterruptedChange(t, harness.workspace.Home())
	edited := filepath.Join(harness.root, "10-r100.conf")
	if err := os.WriteFile(edited, []byte("Host edited\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	pending, err := harness.service.Pending()
	if err != nil || len(pending) != 1 {
		t.Fatalf("Pending = %#v, %v", pending, err)
	}
	identifier := pending[0].ID
	save := application.EditRequest{Kind: application.EditFileRaw, Path: "config", Base: handlerConfig, Raw: handlerConfig + "\nHost dunlin\n"}
	refused := func(name, code string, response *httptest.ResponseRecorder) {
		t.Helper()
		if got := problemCode(t, response.Body.Bytes()); response.Code != http.StatusConflict || got != code {
			t.Errorf("%s = %d %q, want 409 %q", name, response.Code, got, code)
		}
	}

	for _, action := range []string{"rollback", "complete"} {
		refused(action, "recovery_target_changed", harness.call(t, http.MethodPost, "/api/v1/history/recover",
			api.RecoverRequest{TransactionId: identifier, Action: action}, true, true))
	}
	refused("viewing the change", "recovery_target_changed", harness.call(t, http.MethodGet, "/api/v1/history/pending/"+identifier, nil, true, true))
	refused("saving", "workspace_pending_transaction", harness.call(t, http.MethodPost, "/api/v1/config/save", save, true, true))

	response := harness.call(t, http.MethodGet, "/api/v1/history/pending/"+identifier+"/recovery", nil, true, true)
	recovery := decodeAs[api.PendingRecovery](t, response.Body.String())
	if response.Code != http.StatusOK || recovery.CanComplete || recovery.CanRollback || !recovery.CanDiscard || len(recovery.Files) != 2 {
		t.Fatalf("recovery = %d %s, want only the discard", response.Code, response.Body.String())
	}
	if recovery.Files[0].State != "changed" || recovery.Files[1].State != "before" {
		t.Errorf("states = %+v, want the edited file changed and the other before", recovery.Files)
	}

	discard := func() *httptest.ResponseRecorder {
		return harness.call(t, http.MethodPost, "/api/v1/history/discard", api.DiscardPendingRequest{TransactionId: identifier}, true, true)
	}
	if response := discard(); response.Code != http.StatusOK {
		t.Fatalf("discard = %d %s", response.Code, response.Body.String())
	}
	if contents, err := os.ReadFile(edited); err != nil || string(contents) != "Host edited\n" {
		t.Errorf("the edited file = %q, %v; want it left as it is", contents, err)
	}
	if response := harness.call(t, http.MethodPost, "/api/v1/config/save", save, true, true); response.Code != http.StatusOK {
		t.Errorf("saving after the discard = %d %s", response.Code, response.Body.String())
	}
	if response := discard(); response.Code != http.StatusNotFound {
		t.Errorf("the second discard = %d, want 404", response.Code)
	}
}
