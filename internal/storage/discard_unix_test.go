//go:build unix

package storage

import (
	"errors"
	"io/fs"
	"maps"
	"os"
	"testing"
)

// 対象のフォルダを読めないと、中の一時ファイルを消せたか分からない。印を書く前に断り、権限を戻せば取り消せるままにする。
func TestADiscardIsRefusedWhileAFolderCannotBeReadAndTheChangeStillRollsBackLater(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root reads a folder without permission")
	}
	workspace := newTestWorkspace(t)
	identifier, folder, _ := interruptedInFolder(t, workspace)
	manager := restartedManager(t, workspace)
	before := readWholeWorkspace(t, workspace)
	if err := os.Chmod(folder, 0); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(folder, 0o700) })

	recovery, err := manager.PendingRecovery(identifier)
	if err != nil || recovery.CanComplete || recovery.CanRollback || recovery.CanDiscard {
		t.Errorf("PendingRecovery = %#v, %v; want nothing to be possible while the folder is unreadable", recovery, err)
	}
	if state := recovery.Targets[1].State; state != TargetUnreadable {
		t.Errorf("the file in the unreadable folder is %q, want %q", state, TargetUnreadable)
	}
	if _, err := manager.Discard(identifier, allowEveryDiscard); !errors.Is(err, fs.ErrPermission) {
		t.Fatalf("Discard = %v, want the permission failure", err)
	}

	if err := os.Chmod(folder, 0o700); err != nil {
		t.Fatal(err)
	}
	if after := readWholeWorkspace(t, workspace); !maps.Equal(after, before) {
		t.Errorf("a refused discard changed the workspace\nbefore: %v\nafter:  %v", before, after)
	}
	if err := manager.Rollback(identifier); err != nil {
		t.Fatalf("Rollback after the folder became readable = %v", err)
	}
}

// 中の一時ファイルを消せないフォルダ（読めるが書けない）でも、印を書く前に断る。
func TestADiscardIsRefusedWhileAStagedFileCannotBeRemoved(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root writes to a folder without permission")
	}
	workspace := newTestWorkspace(t)
	identifier, folder, _ := interruptedInFolder(t, workspace)
	manager := restartedManager(t, workspace)
	if err := os.Chmod(folder, 0o500); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(folder, 0o700) })
	if _, err := manager.Discard(identifier, allowEveryDiscard); !errors.Is(err, fs.ErrPermission) {
		t.Fatalf("Discard = %v, want the permission failure", err)
	}

	if err := os.Chmod(folder, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := manager.Rollback(identifier); err != nil {
		t.Fatalf("Rollback after the folder became writable = %v", err)
	}
}

// 控えの中を読めないと、一部だけを消して止まる。これも印を書く前に断る。
func TestADiscardIsRefusedWhileTheBackupsCannotBeRead(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root reads a folder without permission")
	}
	workspace := newTestWorkspace(t)
	identifier, _, _ := interruptedInFolder(t, workspace)
	manager := restartedManager(t, workspace)
	backups := manager.backupsDirectory() + "/" + identifier + "/work"
	if err := os.Chmod(backups, 0); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(backups, 0o700) })
	if _, err := manager.Discard(identifier, allowEveryDiscard); !errors.Is(err, fs.ErrPermission) {
		t.Fatalf("Discard = %v, want the permission failure", err)
	}

	if err := os.Chmod(backups, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := manager.Rollback(identifier); err != nil {
		t.Fatalf("Rollback after the backups became readable = %v", err)
	}
}
