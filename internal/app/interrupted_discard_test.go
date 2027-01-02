package app

import (
	"crypto/rand"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"testing"
	"time"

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

// leaveHalfDiscardedChange は、2 つのファイルを書く変更を途中で止め、その記録の破棄も、控えの一部を消した所で止める。
// 変更の記録の ID を返す。
func leaveHalfDiscardedChange(t *testing.T, root string) string {
	t.Helper()
	home := filepath.Dir(root)
	first, second := filepath.Join(root, "10-r100.conf"), filepath.Join(root, "20-mirage.conf")
	var changes []storage.Change
	for _, path := range []string{first, second} {
		if err := os.WriteFile(path, []byte("Host before\n"), 0o600); err != nil {
			t.Fatal(err)
		}
		changes = append(changes, storage.Change{
			Path: path, Contents: []byte("Host after\n"),
			Precondition: storage.Precondition{Exists: true, Digest: storage.Digest([]byte("Host before\n"))},
		})
	}
	result, err := openWorkspace(t, stoppedTargetFileSystem{FileSystem: storage.OSFileSystem{}, stoppedAt: second}, home).
		Commit(storage.Request{Operation: "config.save", Changes: changes})
	if !errors.Is(err, errDiscardStopped) {
		t.Fatalf("commit = %v, want it to stop at the second file", err)
	}
	if err := os.WriteFile(first, []byte("Host edited\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	lastBackup := filepath.Join(result.BackupDir, "20-mirage.conf")
	_, err = openWorkspace(t, stoppedRemovalFileSystem{FileSystem: storage.OSFileSystem{}, stoppedAt: lastBackup}, home).
		Discard(result.ID, func([]string) error { return nil })
	if !errors.Is(err, errDiscardStopped) {
		t.Fatalf("discard = %v, want it to stop at the last backup", err)
	}
	return result.ID
}

// 途中で止まった破棄は、sshcエンジンの起動が終える。終えないと、どの保存も断られたままになる。
func TestBuildingTheEngineFinishesADiscardThatStoppedHalfway(t *testing.T) {
	home := t.TempDir()
	root := filepath.Join(home, ".ssh")
	if err := os.MkdirAll(root, 0o700); err != nil {
		t.Fatal(err)
	}
	// Workspace は開いたときに ~/.ssh のシンボリックリンクを解決する。macOS の一時フォルダはリンクの先にある。
	root, err := filepath.EvalSymlinks(root)
	if err != nil {
		t.Fatal(err)
	}
	identifier := leaveHalfDiscardedChange(t, root)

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
