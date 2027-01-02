package storage

import (
	"bytes"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

const (
	discardedPrivateKeyBefore = "-----BEGIN OPENSSH PRIVATE KEY-----\nbefore\n"
	discardedPrivateKeyAfter  = "-----BEGIN OPENSSH PRIVATE KEY-----\nafter\n"
)

// interruptedThenEdited は、config を書き終え、id_mirage をまだ書いていない所で止まった変更を残し、config を
// 外から書き換える。この記録は、完了も取り消しもできない。
func interruptedThenEdited(t *testing.T, workspace *Workspace) (identifier, config, key string) {
	t.Helper()
	config = writeWorkspaceFile(t, workspace, "config", "Host before\n", 0o600)
	key = writeWorkspaceFile(t, workspace, "id_mirage", discardedPrivateKeyBefore, 0o600)
	identifier = commitWithStaleJournal(t, workspace, 0x31, Request{
		Operation: "connection.update",
		Changes: []Change{
			{Path: config, Contents: []byte("Host after\n"), Precondition: existing("Host before\n")},
			{Path: key, Contents: []byte(discardedPrivateKeyAfter), Precondition: existing(discardedPrivateKeyBefore)},
		},
	})
	if err := os.WriteFile(config, []byte("edited by hand\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	return identifier, config, key
}

func TestDiscardingLeavesTheFilesAsTheyAreAndLetsTheNextChangeBeSaved(t *testing.T) {
	workspace := newTestWorkspace(t)
	identifier, config, key := interruptedThenEdited(t, workspace)
	manager := restartedManager(t, workspace)
	save := Request{Operation: "config.save", Changes: []Change{{Path: filepath.Join(workspace.Root(), "added.conf"), Contents: []byte("Host dunlin\n")}}}
	if _, err := manager.Commit(save); !errors.Is(err, ErrPendingTransaction) {
		t.Fatalf("Commit while the change is interrupted = %v, want ErrPendingTransaction", err)
	}

	touched, err := manager.Discard(identifier)
	if err != nil {
		t.Fatalf("Discard = %v", err)
	}
	if !slices.Equal(touched, []string{config, key}) {
		t.Errorf("Discard reported %v, want the files of the change", touched)
	}
	assertFileContents(t, config, "edited by hand\n")
	assertFileContents(t, key, discardedPrivateKeyBefore)
	if pending, err := manager.Pending(); err != nil || len(pending) != 0 {
		t.Fatalf("Pending after the discard = %#v, %v", pending, err)
	}
	if _, err := manager.Commit(save); err != nil {
		t.Fatalf("Commit after the discard = %v", err)
	}
}

// 控えは暗号化していないことも（鍵を持たない CLI の控え）、ステージした一時ファイルが秘密鍵であることもある。破棄した
// あとには、どちらの中身も ~/.ssh に残さない。
func TestDiscardingLeavesNoCopyOfTheOldOrTheNewContents(t *testing.T) {
	workspace := newTestWorkspace(t)
	identifier, _, key := interruptedThenEdited(t, workspace)
	if copies := filesContaining(t, workspace, discardedPrivateKeyAfter); len(copies) != 1 {
		t.Fatalf("the interrupted change staged %v, want one copy to clean up", copies)
	}
	if copies := filesContaining(t, workspace, discardedPrivateKeyBefore); len(copies) != 2 {
		t.Fatalf("the interrupted change kept %v, want the key and its backup", copies)
	}

	if _, err := restartedManager(t, workspace).Discard(identifier); err != nil {
		t.Fatalf("Discard = %v", err)
	}
	if copies := filesContaining(t, workspace, discardedPrivateKeyAfter); len(copies) != 0 {
		t.Errorf("the staged key is still in %v", copies)
	}
	if copies := filesContaining(t, workspace, discardedPrivateKeyBefore); !slices.Equal(copies, []string{key}) {
		t.Errorf("the previous key is in %v, want only the key itself", copies)
	}
	if _, err := os.Lstat(filepath.Join(workspace.StateDir(), backupDirectoryName, identifier)); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("the backups of the discarded change remain: %v", err)
	}
}

// filesContaining は、~/.ssh の下の、contents を含むファイルを返す。
func filesContaining(t *testing.T, workspace *Workspace, contents string) []string {
	t.Helper()
	var found []string
	err := filepath.WalkDir(workspace.Root(), func(path string, entry fs.DirEntry, err error) error {
		if err != nil || !entry.Type().IsRegular() {
			return err
		}
		body, err := os.ReadFile(path)
		if err == nil && bytes.Contains(body, []byte(contents)) {
			found = append(found, path)
		}
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	return found
}

// 破棄したことは履歴に残す。元に戻せない操作なので、あとからファイルの中身が混ざっている理由をたどれるようにする。
func TestADiscardedChangeIsNotedInTheHistoryWithoutSomethingToRestore(t *testing.T) {
	workspace := newTestWorkspace(t)
	identifier, config, key := interruptedThenEdited(t, workspace)
	manager := restartedManager(t, workspace)
	if _, err := manager.Discard(identifier); err != nil {
		t.Fatal(err)
	}

	history, err := manager.History()
	if err != nil || len(history) != 1 {
		t.Fatalf("History = %#v, %v; want the discard alone", history, err)
	}
	if history[0].Operation != OperationDiscard || !slices.Equal(history[0].Paths, []string{config, key}) {
		t.Errorf("History = %#v, want the discard with the files of the change", history[0])
	}
	if reversal, err := manager.Reversal(identifier); err != nil || len(reversal.Request.Changes) != 0 {
		t.Errorf("Reversal = %#v, %v; want nothing to write back", reversal, err)
	}
}

// 対象のフォルダごとシンボリックリンクやファイルに置き換えられていても破棄できる。リンクの先は触らない。
func TestDiscardingWorksAfterAFolderOfTheChangeWasReplaced(t *testing.T) {
	replacements := map[string]func(t *testing.T, folder string){
		"symbolic link": func(t *testing.T, folder string) {
			elsewhere := filepath.Join(t.TempDir(), "conf.d")
			if err := os.Rename(folder, elsewhere); err != nil {
				t.Fatal(err)
			}
			if err := os.Symlink(elsewhere, folder); err != nil {
				t.Skipf("symbolic links are not available: %v", err)
			}
		},
		"file": func(t *testing.T, folder string) {
			if err := os.RemoveAll(folder); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(folder, []byte("not a folder\n"), 0o600); err != nil {
				t.Fatal(err)
			}
		},
		"nothing": func(t *testing.T, folder string) {
			if err := os.RemoveAll(folder); err != nil {
				t.Fatal(err)
			}
		},
	}
	for name, replace := range replacements {
		t.Run(name, func(t *testing.T) {
			workspace := newTestWorkspace(t)
			folder := filepath.Join(workspace.Root(), "conf.d")
			if err := os.Mkdir(folder, 0o700); err != nil {
				t.Fatal(err)
			}
			first := writeWorkspaceFile(t, workspace, filepath.Join("conf.d", "10-r100.conf"), "Host r100\n", 0o600)
			second := writeWorkspaceFile(t, workspace, filepath.Join("conf.d", "20-mirage.conf"), "Host mirage\n", 0o600)
			identifier := commitWithStaleJournal(t, workspace, 0x32, Request{
				Operation: "config.save",
				Changes: []Change{
					{Path: first, Contents: []byte("Host r100\n  Port 2222\n"), Precondition: existing("Host r100\n")},
					{Path: second, Contents: []byte("Host mirage\n  User ops\n"), Precondition: existing("Host mirage\n")},
				},
			})
			replace(t, folder)
			manager := restartedManager(t, workspace)

			recovery, err := manager.PendingRecovery(identifier)
			if err != nil || recovery.CanComplete || recovery.CanRollback || !recovery.CanDiscard {
				t.Fatalf("PendingRecovery = %#v, %v; want only the discard", recovery, err)
			}
			for _, target := range recovery.Targets {
				if target.State != TargetChanged {
					t.Errorf("%s is %q after its folder was replaced, want %q", target.Path, target.State, TargetChanged)
				}
			}
			if _, err := manager.Discard(identifier); err != nil {
				t.Fatalf("Discard = %v", err)
			}
			if pending, err := manager.Pending(); err != nil || len(pending) != 0 {
				t.Fatalf("Pending after the discard = %#v, %v", pending, err)
			}
		})
	}
}

// マスターパスワードの変更の控えは、前の鍵で暗号化したファイルを開ける唯一の写しである。途中で止まった記録を破棄すると、
// まだ前の鍵のままのファイルを開けなくなるので断る。
func TestTheRecordOfAMasterPasswordChangeIsNotDiscarded(t *testing.T) {
	workspace := newTestWorkspace(t)
	first := writeWorkspaceFile(t, workspace, "first.sealed", "old key 1\n", 0o600)
	second := writeWorkspaceFile(t, workspace, "second.sealed", "old key 2\n", 0o600)
	budget := &crashBudget{limit: -1}
	workspace.fileSystem = stoppingFileSystem{FileSystem: stopAfterFirstTarget{FileSystem: OSFileSystem{}, target: second}, budget: budget}
	manager := NewManager(workspace, fixedClock(), bytes.NewReader(bytes.Repeat([]byte{0x33}, 4096)))
	if !runUntilStopped(func() {
		_, _ = manager.CommitAtomicDiscardBackups(Request{Operation: "secret.rekey", Changes: []Change{
			{Path: first, Contents: []byte("new key 1\n"), Precondition: existing("old key 1\n")},
			{Path: second, Contents: []byte("new key 2\n"), Precondition: existing("old key 2\n")},
		}})
	}) {
		t.Fatal("the master password change was not interrupted")
	}
	workspace.fileSystem = OSFileSystem{}
	if err := os.WriteFile(first, []byte("edited by hand\n"), 0o600); err != nil {
		t.Fatal(err)
	}

	restarted := restartedManager(t, workspace)
	pending, err := restarted.Pending()
	if err != nil || len(pending) != 1 {
		t.Fatalf("Pending = %#v, %v", pending, err)
	}
	recovery, err := restarted.PendingRecovery(pending[0].ID)
	if err != nil || recovery.CanComplete || recovery.CanRollback || recovery.CanDiscard {
		t.Fatalf("PendingRecovery = %#v, %v; want nothing that can be done", recovery, err)
	}
	if _, err := restarted.Discard(pending[0].ID); !errors.Is(err, ErrCannotDiscard) {
		t.Fatalf("Discard = %v, want ErrCannotDiscard", err)
	}
	if kept := filesContaining(t, workspace, "old key 1\n"); len(kept) != 1 || !strings.Contains(kept[0], backupDirectoryName) {
		t.Errorf("the previous contents are in %v, want the backup to remain", kept)
	}
}

// stopAfterFirstTarget は、target への置き換えの手前でプロセスを止める。
type stopAfterFirstTarget struct {
	FileSystem
	target string
}

func (f stopAfterFirstTarget) Rename(oldPath, newPath string) error {
	if newPath == f.target {
		panic(processStopped{})
	}
	return f.FileSystem.Rename(oldPath, newPath)
}

// 控えを消せなかった破棄は、消せたように報告しない。記録は残り、もう一度の破棄が続きから終える。
func TestADiscardThatCannotRemoveABackupCanBeRepeated(t *testing.T) {
	workspace := newTestWorkspace(t)
	identifier, config, _ := interruptedThenEdited(t, workspace)
	backup := filepath.Join(workspace.StateDir(), backupDirectoryName, identifier, "config")
	refused := errors.New("injected removal failure")
	workspace.fileSystem = faultyFileSystem{FileSystem: OSFileSystem{}, failOn: func(operation, path string) error {
		if operation == "remove" && path == backup {
			return refused
		}
		return nil
	}}
	manager := restartedManager(t, workspace)
	if _, err := manager.Discard(identifier); !errors.Is(err, refused) {
		t.Fatalf("Discard = %v, want the removal failure", err)
	}
	pending, err := manager.Pending()
	if err != nil || len(pending) != 1 || !pending[0].Discarding {
		t.Fatalf("Pending = %#v, %v; want the started discard", pending, err)
	}

	workspace.fileSystem = OSFileSystem{}
	if _, err := manager.Discard(identifier); err != nil {
		t.Fatalf("the second Discard = %v", err)
	}
	if pending, err := manager.Pending(); err != nil || len(pending) != 0 {
		t.Fatalf("Pending after the second discard = %#v, %v", pending, err)
	}
	assertFileContents(t, config, "edited by hand\n")
}

func TestDiscardingAnUnknownChangeIsRefused(t *testing.T) {
	workspace := newTestWorkspace(t)
	if _, err := restartedManager(t, workspace).Discard("20260805T120000.000-aabbccdd"); !errors.Is(err, ErrUnknownTransaction) {
		t.Fatalf("Discard = %v, want ErrUnknownTransaction", err)
	}
}
