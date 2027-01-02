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

func TestDiscardingAChangeLocksAVaultThatNoLongerOpens(t *testing.T) {
	harness := newConnectionUpdateHarness(t, "Host web\n  HostName web.example.com\n")
	identifier := leaveEditedVaultWrite(t, harness, []byte("edited by hand"))

	if err := harness.service.DiscardPending(identifier); err != nil {
		t.Fatalf("DiscardPending = %v", err)
	}
	if harness.secrets.Unlocked() {
		t.Error("the vault in memory stays open although the file on the disk no longer opens")
	}
}
