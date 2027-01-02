package application

import (
	"crypto/rand"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"sshc/internal/secret"
	"sshc/internal/storage"
)

func TestPendingRecoveryNamesTheFilesAsTheScreenDoesAndSaysWhichWasEdited(t *testing.T) {
	service, _, identifier := interruptedChangeOfEveryKind(t)
	if err := os.WriteFile(filepath.Join(service.workspace.Root(), "config"), []byte("Host edited\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	recovery, err := service.PendingRecovery(identifier)
	if err != nil {
		t.Fatal(err)
	}
	if recovery.ID != identifier || recovery.CanComplete || recovery.CanRollback || !recovery.CanDiscard {
		t.Errorf("recovery = %+v, want only the discard to be possible", recovery)
	}
	states := map[string]string{}
	for _, file := range recovery.Files {
		states[file.Path] = file.State
	}
	for path, want := range map[string]string{"config": "changed", "id_test": "after", "sshc/metadata.json": "before"} {
		if states[path] != want {
			t.Errorf("%s is %q, want %q (all: %v)", path, states[path], want, states)
		}
	}
}

// leaveEditedVaultWrite は、Vault を書き終えて config の手前で止まった変更を残し、Vault のファイルを edited に
// 書き換える。メモリの Vault は書き換えの前のままである。
func leaveEditedVaultWrite(t *testing.T, harness connectionUpdateHarness, edited []byte) string {
	t.Helper()
	config := filepath.Join(harness.workspace.Root(), "config")
	vault := filepath.Join(harness.workspace.Root(), filepath.FromSlash(secret.WorkspacePath))
	before, err := os.ReadFile(vault)
	if err != nil {
		t.Fatal(err)
	}
	stopped, err := storage.NewWorkspace(renameRefusingFileSystem{FileSystem: storage.OSFileSystem{}, refused: config}, harness.workspace.Home())
	if err != nil {
		t.Fatal(err)
	}
	current := readFile(t, harness.workspace, "config")
	result, err := storage.NewManager(stopped, time.Now, rand.Reader).Commit(storage.Request{Operation: "connection.update", Changes: []storage.Change{
		{Path: vault, Contents: []byte("interrupted"), Precondition: storage.Precondition{Exists: true, Digest: storage.Digest(before)}},
		{Path: config, Contents: []byte(current + "\n"), Precondition: storage.Precondition{Exists: true, Digest: storage.Digest([]byte(current))}},
	}})
	if !errors.Is(err, errInjectedRename) {
		t.Fatalf("commit = %v, want the injected rename failure", err)
	}
	if err := os.WriteFile(vault, edited, 0o600); err != nil {
		t.Fatal(err)
	}
	return result.ID
}

// 破棄はファイルを今のまま残すので、Vault のファイルが外から書き換えられていれば、メモリの Vault を今のファイルに
// 合わせる。合わせないと、古いパスワードを渡し続け、次の Vault の保存もディスクとの食い違いで断られる。
func TestDiscardingAChangeReadsTheVaultThatIsOnTheDiskNow(t *testing.T) {
	harness := newConnectionUpdateHarness(t, "Host web\n  HostName web.example.com\n")
	if err := setTestBoundPassword(harness, "web", "on the disk"); err != nil {
		t.Fatal(err)
	}
	earlier, err := os.ReadFile(filepath.Join(harness.workspace.Root(), filepath.FromSlash(secret.WorkspacePath)))
	if err != nil {
		t.Fatal(err)
	}
	if err := setTestBoundPassword(harness, "web", "in memory"); err != nil {
		t.Fatal(err)
	}
	identifier := leaveEditedVaultWrite(t, harness, earlier)

	if err := harness.service.DiscardPending(identifier); err != nil {
		t.Fatalf("DiscardPending = %v", err)
	}
	if got := testBoundPasswordFor(harness.secrets, "web"); got != "on the disk" {
		t.Errorf("password after the discard = %q, want the one in the vault on the disk", got)
	}
	if err := setTestBoundPassword(harness, "web", "next"); err != nil {
		t.Errorf("a vault save after the discard: %v", err)
	}
}

// Vault のファイルが壊れていると、今の中身は、メモリの Vault と、この変更の控えにしか無い。破棄はどちらも失わせるので断る。
func TestAChangeIsNotDiscardedWhileTheVaultOnTheDiskDoesNotOpen(t *testing.T) {
	harness := newConnectionUpdateHarness(t, "Host web\n  HostName web.example.com\n")
	if err := setTestBoundPassword(harness, "web", "kept"); err != nil {
		t.Fatal(err)
	}
	identifier := leaveEditedVaultWrite(t, harness, []byte("damaged"))
	backup := filepath.Join(harness.workspace.StateDir(), storage.BackupDirectoryName, identifier, filepath.FromSlash(secret.WorkspacePath))

	recovery, err := harness.service.PendingRecovery(identifier)
	if err != nil || recovery.CanDiscard {
		t.Errorf("recovery = %+v, %v; want the discard not to be offered", recovery, err)
	}
	if state := recovery.Files[0].State; state != pendingFileUnopenable {
		t.Errorf("the vault is %q, want %q", state, pendingFileUnopenable)
	}
	if err := harness.service.DiscardPending(identifier); !errors.Is(err, ErrStoredVaultUnopenable) {
		t.Fatalf("DiscardPending = %v, want ErrStoredVaultUnopenable", err)
	}
	if got := testBoundPasswordFor(harness.secrets, "web"); got != "kept" {
		t.Errorf("password after the refused discard = %q, want the vault in memory to stay open", got)
	}
	if _, err := os.Lstat(backup); err != nil {
		t.Errorf("the backup of the vault: %v, want it kept", err)
	}
	pending, err := harness.service.Pending()
	if err != nil || len(pending) != 1 || pending[0].Status != "staged" {
		t.Errorf("Pending = %+v, %v; want the change left as it was", pending, err)
	}
}

// ロック中は、ディスクの Vault を開けるかを確かめられない。確かめられないまま控えを失わない。
func TestAChangeThatWroteTheVaultIsNotDiscardedWhileTheVaultIsLocked(t *testing.T) {
	harness := newConnectionUpdateHarness(t, "Host web\n  HostName web.example.com\n")
	vault, err := os.ReadFile(filepath.Join(harness.workspace.Root(), filepath.FromSlash(secret.WorkspacePath)))
	if err != nil {
		t.Fatal(err)
	}
	identifier := leaveEditedVaultWrite(t, harness, vault)
	harness.secrets.Lock()

	if err := harness.service.DiscardPending(identifier); !errors.Is(err, secret.ErrLocked) {
		t.Fatalf("DiscardPending = %v, want ErrLocked", err)
	}
	if err := harness.secrets.Unlock(connectionUpdatePassphrase); err != nil {
		t.Fatal(err)
	}
	if err := harness.service.DiscardPending(identifier); err != nil {
		t.Fatalf("DiscardPending after unlocking = %v", err)
	}
}
