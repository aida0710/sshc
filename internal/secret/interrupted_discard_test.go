package secret_test

import (
	"crypto/rand"
	"errors"
	"path/filepath"
	"testing"
	"time"

	"sshc/internal/secret"
	"sshc/internal/storage"
)

var errInjectedRemoval = errors.New("injected removal failure")

// folderKeepingFileSystem は、ファイルは消せるが、refused のフォルダを消せないファイルシステムである。
type folderKeepingFileSystem struct {
	storage.FileSystem
	refused string
}

func (fileSystem folderKeepingFileSystem) Remove(path string) error {
	if path == fileSystem.refused {
		return errInjectedRemoval
	}
	return fileSystem.FileSystem.Remove(path)
}

// 途中で止まった破棄は、完了も取り消しもできない。起動時の自動の復旧が、これを判別できない記録として断ると、
// sshcエンジンが起動せず、Historyから破棄をやり直せない。
func TestStartupLeavesAHalfDiscardedVaultWriteForHistory(t *testing.T) {
	workspace := leavePendingVaultWrite(t, "", vaultOnlyWriters["set"])
	pending, err := storage.NewManager(workspace, time.Now, rand.Reader).Pending()
	if err != nil || len(pending) != 1 {
		t.Fatalf("Pending = %#v, %v", pending, err)
	}
	backups := filepath.Join(workspace.StateDir(), storage.BackupDirectoryName, pending[0].ID)
	refusing, err := storage.NewWorkspace(folderKeepingFileSystem{FileSystem: storage.OSFileSystem{}, refused: backups}, workspace.Home())
	if err != nil {
		t.Fatal(err)
	}
	allow := func([]string) error { return nil }
	if _, err := storage.NewManager(refusing, time.Now, rand.Reader).Discard(pending[0].ID, allow); !errors.Is(err, errInjectedRemoval) {
		t.Fatalf("Discard = %v, want it to stop after the backup was removed", err)
	}

	restarted, restartedManager := newProductionWiredService(t, workspace)
	if err := restarted.AutoUnlock(); err != nil {
		t.Fatalf("AutoUnlock = %v, want the engine to start", err)
	}
	if !restarted.Unlocked() {
		t.Error("the vault without a password stayed locked")
	}
	if remaining, err := restartedManager.Pending(); err != nil || len(remaining) != 1 || !remaining[0].Discarding {
		t.Fatalf("Pending after the start = %#v, %v; want the discard to be repeated from History", remaining, err)
	}
	if err := restarted.SetCredential(secret.KindPassword, "mirage", "value"); !errors.Is(err, storage.ErrPendingTransaction) {
		t.Fatalf("a vault write = %v, want it refused until the discard ends", err)
	}
}
