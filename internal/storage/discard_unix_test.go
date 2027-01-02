//go:build unix

package storage

import (
	"errors"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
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

// 対象のファイルを読めないだけなら、権限を戻せば、取り消しも完了もできる。元に戻せない破棄は、それまで断る。
func TestADiscardIsRefusedWhileAFileOfTheChangeCannotBeRead(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root reads a file without permission")
	}
	workspace := newTestWorkspace(t)
	identifier, folder, _ := interruptedInFolder(t, workspace)
	key := filepath.Join(folder, "id_mirage")
	manager := restartedManager(t, workspace)
	before := readWholeWorkspace(t, workspace)
	if err := os.Chmod(key, 0); err != nil {
		t.Fatal(err)
	}

	recovery, err := manager.PendingRecovery(identifier)
	if err != nil || recovery.CanDiscard || recovery.Targets[1].State != TargetUnreadable {
		t.Errorf("PendingRecovery = %#v, %v; want no discard while the file is unreadable", recovery, err)
	}
	if _, err := manager.Discard(identifier, allowEveryDiscard); !errors.Is(err, fs.ErrPermission) {
		t.Fatalf("Discard = %v, want the permission failure", err)
	}
	if err := os.Chmod(key, 0o600); err != nil {
		t.Fatal(err)
	}
	if after := readWholeWorkspace(t, workspace); !maps.Equal(after, before) {
		t.Errorf("a refused discard changed the workspace\nbefore: %v\nafter:  %v", before, after)
	}
	if recovery, err := manager.PendingRecovery(identifier); err != nil || !recovery.CanComplete || !recovery.CanRollback {
		t.Errorf("PendingRecovery after the file became readable = %#v, %v; want both recoveries", recovery, err)
	}
}

// 権限を戻せないファイルも、別の名前に変えれば、変更されたファイルとして破棄できる。行き止まりにはしない。
func TestAnUnreadableFileThatWasMovedAsideNoLongerBlocksTheDiscard(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root reads a file without permission")
	}
	workspace := newTestWorkspace(t)
	identifier, folder, _ := interruptedInFolder(t, workspace)
	key := filepath.Join(folder, "id_mirage")
	if err := errors.Join(os.Chmod(key, 0), os.Rename(key, key+".unreadable")); err != nil {
		t.Fatal(err)
	}
	manager := restartedManager(t, workspace)
	if recovery, err := manager.PendingRecovery(identifier); err != nil || !recovery.CanDiscard {
		t.Errorf("PendingRecovery = %#v, %v; want the discard to be possible", recovery, err)
	}
	if _, err := manager.Discard(identifier, allowEveryDiscard); err != nil {
		t.Fatalf("Discard = %v", err)
	}
}

// 控えを取らない変更は、完了しかできない。破棄が断られるまでに一時ファイルを1つでも消すと、完了もできなくなる。
func TestARefusedDiscardLeavesAChangeWithoutBackupsReadyToComplete(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root writes to a folder without permission")
	}
	workspace := newTestWorkspace(t)
	folder := filepath.Join(workspace.Root(), "work")
	if err := os.Mkdir(folder, 0o700); err != nil {
		t.Fatal(err)
	}
	var changes []Change
	for _, name := range []string{"10-first.conf", "20-second.conf", filepath.Join("work", "30-third.conf")} {
		path := writeWorkspaceFile(t, workspace, name, "Host before\n", 0o600)
		changes = append(changes, Change{Path: path, Contents: []byte("Host after\n"), Precondition: existing("Host before\n"), SkipBackup: true})
	}
	identifier := commitWithStaleJournal(t, workspace, 0x45, Request{Operation: "config.save", Changes: changes})
	manager := restartedManager(t, workspace)
	if recovery, err := manager.PendingRecovery(identifier); err != nil || !recovery.CanComplete || recovery.CanRollback {
		t.Fatalf("PendingRecovery = %#v, %v; want a change that can only be completed", recovery, err)
	}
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
	if err := manager.Complete(identifier); err != nil {
		t.Fatalf("Complete after the refused discard = %v", err)
	}
	for _, change := range changes {
		assertFileContents(t, change.Path, "Host after\n")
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
