package app

import (
	"crypto/rand"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"testing"
	"time"

	"sshc/internal/secret"
	"sshc/internal/storage"
)

var errDiscardStopped = errors.New("the discard stopped before this removal")

// stoppedRemovalFileSystem は、stoppedAt を消す操作だけが失敗するファイルシステムである。
type stoppedRemovalFileSystem struct {
	storage.FileSystem
	stoppedAt string
}

func (fileSystem stoppedRemovalFileSystem) Remove(path string) error {
	if path == fileSystem.stoppedAt {
		return errDiscardStopped
	}
	return fileSystem.FileSystem.Remove(path)
}

// stoppedTargetFileSystem は、stoppedAt への置き換えだけが失敗するファイルシステムである。
type stoppedTargetFileSystem struct {
	storage.FileSystem
	stoppedAt string
}

func (fileSystem stoppedTargetFileSystem) Rename(oldPath, newPath string) error {
	if newPath == fileSystem.stoppedAt {
		return errDiscardStopped
	}
	return fileSystem.FileSystem.Rename(oldPath, newPath)
}

// openWorkspace は、fileSystem で home の ~/.ssh を開いた Manager を返す。
func openWorkspace(t *testing.T, fileSystem storage.FileSystem, home string) *storage.Manager {
	t.Helper()
	workspace, err := storage.NewWorkspace(fileSystem, home)
	if err != nil {
		t.Fatal(err)
	}
	return storage.NewManager(workspace, time.Now, rand.Reader)
}

// leaveHalfDiscardedChange は、names のファイルを書く変更を、最後のファイルの手前で止め、その記録の破棄も、最後の控えを
// 消す手前で止める。names は控えを消す順（名前の順）に並べる。変更の記録の ID を返す。
func leaveHalfDiscardedChange(t *testing.T, root string, names ...string) string {
	t.Helper()
	home := filepath.Dir(root)
	last := names[len(names)-1]
	var changes []storage.Change
	for _, name := range names {
		path := filepath.Join(root, filepath.FromSlash(name))
		before, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		changes = append(changes, storage.Change{
			Path: path, Contents: append(before, []byte("# changed\n")...),
			Precondition: storage.Precondition{Exists: true, Digest: storage.Digest(before)},
		})
	}
	result, err := openWorkspace(t, stoppedTargetFileSystem{FileSystem: storage.OSFileSystem{}, stoppedAt: changes[len(changes)-1].Path}, home).
		Commit(storage.Request{Operation: "connection.update", Changes: changes})
	if !errors.Is(err, errDiscardStopped) {
		t.Fatalf("commit = %v, want it to stop at %s", err, last)
	}
	if err := os.WriteFile(filepath.Join(root, filepath.FromSlash(names[0])), []byte("Host edited\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	lastBackup := filepath.Join(result.BackupDir, filepath.FromSlash(last))
	_, err = openWorkspace(t, stoppedRemovalFileSystem{FileSystem: storage.OSFileSystem{}, stoppedAt: lastBackup}, home).
		Discard(result.ID, func([]string) error { return nil })
	if !errors.Is(err, errDiscardStopped) {
		t.Fatalf("discard = %v, want it to stop at the last backup", err)
	}
	return result.ID
}

// homeWithFiles は、names のファイルを持つ ~/.ssh を一時フォルダに作り、ホームと ~/.ssh のパスを返す。
func homeWithFiles(t *testing.T, names ...string) (home, root string) {
	t.Helper()
	home = t.TempDir()
	root = filepath.Join(home, ".ssh")
	if err := os.MkdirAll(root, 0o700); err != nil {
		t.Fatal(err)
	}
	// Workspace は開いたときに ~/.ssh のシンボリックリンクを解決する。macOS の一時フォルダはリンクの先にある。
	root, err := filepath.EvalSymlinks(root)
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range names {
		if err := os.WriteFile(filepath.Join(root, name), []byte("Host before\n"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	return home, root
}

// 途中で止まった破棄は、sshcエンジンの起動が終える。終えないと、どの保存も断られたままになる。
func TestBuildingTheEngineFinishesADiscardThatStoppedHalfway(t *testing.T) {
	home, root := homeWithFiles(t, "10-r100.conf", "20-mirage.conf")
	identifier := leaveHalfDiscardedChange(t, root, "10-r100.conf", "20-mirage.conf")

	services, err := newEngineServices(Dependencies{Home: home, Random: rand.Reader})
	if err != nil {
		t.Fatal(err)
	}
	if pending, err := services.transactions.Pending(); err != nil || len(pending) != 0 {
		t.Fatalf("Pending after the start = %#v, %v; want the discard finished", pending, err)
	}
	if _, err := os.Lstat(filepath.Join(root, "sshc", storage.BackupDirectoryName, identifier)); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("the backups of the discarded change remain: %v", err)
	}
	if contents, err := os.ReadFile(filepath.Join(root, "10-r100.conf")); err != nil || string(contents) != "Host edited\n" {
		t.Errorf("the edited file = %q, %v; want it left as it is", contents, err)
	}
}

// Vault の控えが残る破棄は、起動のときはまだ Vault を開けるか確かめられないので、終えずに残す。ロックを解除したあと、
// History から続ければ、ほかの変更を保存できるようになる。
func TestBuildingTheEngineLeavesADiscardThatWouldLoseAVaultBackupForHistory(t *testing.T) {
	for name, passphrase := range map[string]string{"with a master password": "a master password for this test", "without a password": ""} {
		t.Run(name, func(t *testing.T) { checkVaultDiscardIsLeftForHistory(t, passphrase) })
	}
}

func checkVaultDiscardIsLeftForHistory(t *testing.T, passphrase string) {
	t.Helper()
	home, root := homeWithFiles(t, "10-r100.conf")
	first, err := newEngineServices(Dependencies{Home: home, Random: rand.Reader})
	if err != nil {
		t.Fatal(err)
	}
	if err := first.vault.Initialise(passphrase); err != nil {
		t.Fatal(err)
	}
	identifier := leaveHalfDiscardedChange(t, root, "10-r100.conf", secret.WorkspacePath)
	backup := filepath.Join(root, "sshc", storage.BackupDirectoryName, identifier, filepath.FromSlash(secret.WorkspacePath))

	services, err := newEngineServices(Dependencies{Home: home, Random: rand.Reader})
	if err != nil {
		t.Fatalf("the start = %v, want the engine to start with the discard left", err)
	}
	if _, err := os.Lstat(backup); err != nil {
		t.Errorf("the backup of the vault after the start: %v, want it kept", err)
	}
	pending, err := services.config.Pending()
	if err != nil || len(pending) != 1 || pending[0].ID != identifier {
		t.Fatalf("Pending after the start = %+v, %v; want the discard to be listed in History", pending, err)
	}

	if passphrase != "" {
		if err := services.vault.Unlock(passphrase); err != nil {
			t.Fatal(err)
		}
	}
	if recovery, err := services.config.PendingRecovery(identifier); err != nil || !recovery.CanDiscard {
		t.Errorf("recovery = %+v, %v; want the discard to be offered", recovery, err)
	}
	if err := services.config.DiscardPending(identifier); err != nil {
		t.Fatalf("DiscardPending after unlocking = %v", err)
	}
	if err := services.vault.SetCredential(secret.KindPassword, "mirage", "value"); err != nil {
		t.Errorf("a vault save after the discard: %v", err)
	}
}
