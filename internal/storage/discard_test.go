package storage

import (
	"bytes"
	"errors"
	"io/fs"
	"maps"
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

func allowEveryDiscard([]string) error { return nil }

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

	touched, err := manager.Discard(identifier, allowEveryDiscard)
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

	if _, err := restartedManager(t, workspace).Discard(identifier, allowEveryDiscard); err != nil {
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
	if _, err := manager.Discard(identifier, allowEveryDiscard); err != nil {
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
			if _, err := manager.Discard(identifier, allowEveryDiscard); err != nil {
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
	if _, err := restarted.Discard(pending[0].ID, allowEveryDiscard); !errors.Is(err, ErrCannotDiscard) {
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

// refusingRemovalOf は、path を消す操作だけを refused で断るファイルシステムである。
func refusingRemovalOf(path string, refused error) FileSystem {
	return faultyFileSystem{FileSystem: OSFileSystem{}, failOn: func(operation, target string) error {
		if operation == "remove" && target == path {
			return refused
		}
		return nil
	}}
}

// 控えを1つも消していない失敗なら、変更はまだ取り消せる。破棄を始めた印を残して、取り消しまでできなくしない。
func TestADiscardThatFailsBeforeRemovingABackupCanStillBeRolledBack(t *testing.T) {
	workspace := newTestWorkspace(t)
	identifier, config, key := interruptedThenEdited(t, workspace)
	backup := filepath.Join(workspace.StateDir(), backupDirectoryName, identifier, "config")
	refused := errors.New("injected removal failure")
	workspace.fileSystem = refusingRemovalOf(backup, refused)
	if _, err := restartedManager(t, workspace).Discard(identifier, allowEveryDiscard); !errors.Is(err, refused) {
		t.Fatalf("Discard = %v, want the removal failure", err)
	}

	workspace.fileSystem = OSFileSystem{}
	if err := os.WriteFile(config, []byte("Host after\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := restartedManager(t, workspace).Rollback(identifier); err != nil {
		t.Fatalf("Rollback after the failed discard = %v", err)
	}
	assertFileContents(t, config, "Host before\n")
	assertFileContents(t, key, discardedPrivateKeyBefore)
}

// 控えの一部を消したあとの失敗では、取り消すと新旧が混ざる。記録は破棄の途中のまま残り、もう一度の破棄が続きから終える。
func TestADiscardThatFailsAfterRemovingABackupCanBeRepeated(t *testing.T) {
	workspace := newTestWorkspace(t)
	identifier, config, _ := interruptedThenEdited(t, workspace)
	backup := filepath.Join(workspace.StateDir(), backupDirectoryName, identifier, "id_mirage")
	refused := errors.New("injected removal failure")
	workspace.fileSystem = refusingRemovalOf(backup, refused)
	manager := restartedManager(t, workspace)
	if _, err := manager.Discard(identifier, allowEveryDiscard); !errors.Is(err, refused) {
		t.Fatalf("Discard = %v, want the removal failure", err)
	}
	pending, err := manager.Pending()
	if err != nil || len(pending) != 1 || !pending[0].Discarding {
		t.Fatalf("Pending = %#v, %v; want the started discard", pending, err)
	}

	workspace.fileSystem = OSFileSystem{}
	if _, err := manager.Discard(identifier, allowEveryDiscard); err != nil {
		t.Fatalf("the second Discard = %v", err)
	}
	if pending, err := manager.Pending(); err != nil || len(pending) != 0 {
		t.Fatalf("Pending after the second discard = %#v, %v", pending, err)
	}
	assertFileContents(t, config, "edited by hand\n")
}

// halfDiscarded は、config の控えを消し、鍵の控えを消せずに止まった破棄を残す。鍵の控えのパスも返す。
func halfDiscarded(t *testing.T, workspace *Workspace) (identifier, key, backup string) {
	t.Helper()
	identifier, _, key = interruptedThenEdited(t, workspace)
	backup = filepath.Join(workspace.StateDir(), backupDirectoryName, identifier, "id_mirage")
	refused := errors.New("injected removal failure")
	workspace.fileSystem = refusingRemovalOf(backup, refused)
	if _, err := restartedManager(t, workspace).Discard(identifier, allowEveryDiscard); !errors.Is(err, refused) {
		t.Fatalf("Discard = %v, want the removal failure", err)
	}
	workspace.fileSystem = OSFileSystem{}
	return identifier, key, backup
}

// 途中で止まった破棄の続きも、まだ残っている控えを失う。最初の破棄と同じく、失ってよいかを呼び出し側に尋ねる。もう無い
// 控えは、断っても戻らないので尋ねない。
func TestContinuingADiscardAsksAboutTheBackupsThatRemain(t *testing.T) {
	workspace := newTestWorkspace(t)
	identifier, key, backup := halfDiscarded(t, workspace)
	manager := restartedManager(t, workspace)
	recovery, err := manager.PendingRecovery(identifier)
	if err != nil || !slices.Equal(recovery.DiscardLoses, []string{key}) {
		t.Errorf("PendingRecovery = %#v, %v; want it to say that only the backup of the key would be lost", recovery, err)
	}
	refused := errors.New("the caller refuses")
	var asked []string
	if _, err := manager.Discard(identifier, func(losing []string) error { asked = losing; return refused }); !errors.Is(err, refused) {
		t.Fatalf("Discard = %v, want the refusal of the caller", err)
	}
	if !slices.Equal(asked, []string{key}) {
		t.Errorf("the caller was asked about %v, want %s", asked, key)
	}
	assertFileContents(t, backup, discardedPrivateKeyBefore)
	if _, err := manager.Discard(identifier, allowEveryDiscard); err != nil {
		t.Fatalf("the allowed Discard = %v", err)
	}
}

// 起動時の片付けは、失ってよいと確かめられない控えの残る破棄を飛ばす。起動は失敗にせず、あとで History から続けられる。
func TestTheStartLeavesADiscardWhoseBackupMayNotBeLost(t *testing.T) {
	workspace := newTestWorkspace(t)
	identifier, _, backup := halfDiscarded(t, workspace)
	manager := restartedManager(t, workspace)
	if err := manager.FinishInterruptedDiscards(func([]string) error { return errors.New("the caller cannot tell yet") }); err != nil {
		t.Fatalf("FinishInterruptedDiscards = %v, want the record to be left without a failure", err)
	}
	assertFileContents(t, backup, discardedPrivateKeyBefore)
	if pending, err := manager.Pending(); err != nil || len(pending) != 1 || !pending[0].Discarding {
		t.Fatalf("Pending = %#v, %v; want the discard left to be continued", pending, err)
	}
	if _, err := manager.Discard(identifier, allowEveryDiscard); err != nil {
		t.Fatalf("Discard after the start = %v", err)
	}
}

// 呼び出し側の確かめが断ったら、何も消さず、記録も変えない。
func TestADiscardTheCallerRefusesChangesNothing(t *testing.T) {
	workspace := newTestWorkspace(t)
	identifier, config, key := interruptedThenEdited(t, workspace)
	manager := restartedManager(t, workspace)
	before := readWholeWorkspace(t, workspace)
	refused := errors.New("the caller refuses")
	var asked []string
	if _, err := manager.Discard(identifier, func(touched []string) error { asked = touched; return refused }); !errors.Is(err, refused) {
		t.Fatalf("Discard = %v, want the refusal of the caller", err)
	}
	if !slices.Equal(asked, []string{config, key}) {
		t.Errorf("the caller was asked about %v, want the files of the change", asked)
	}
	if after := readWholeWorkspace(t, workspace); !maps.Equal(after, before) {
		t.Errorf("a refused discard changed the workspace\nbefore: %v\nafter:  %v", before, after)
	}
}

// readWholeWorkspace は、sshc の状態のフォルダ（記録と控え）も含めて、~/.ssh の下の全部のファイルの中身を返す。
func readWholeWorkspace(t *testing.T, workspace *Workspace) map[string]string {
	t.Helper()
	files := map[string]string{}
	err := filepath.WalkDir(workspace.Root(), func(path string, entry fs.DirEntry, err error) error {
		if err != nil || !entry.Type().IsRegular() {
			return err
		}
		body, err := os.ReadFile(path)
		files[path] = string(body)
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	return files
}

// interruptedInFolder は、~/.ssh/work の中の鍵を、ステージしてからまだ書いていない所で止まった変更を残す。
func interruptedInFolder(t *testing.T, workspace *Workspace) (identifier, folder, staged string) {
	t.Helper()
	config := writeWorkspaceFile(t, workspace, "config", "Host before\n", 0o600)
	folder = filepath.Join(workspace.Root(), "work")
	if err := os.Mkdir(folder, 0o700); err != nil {
		t.Fatal(err)
	}
	key := writeWorkspaceFile(t, workspace, filepath.Join("work", "id_mirage"), discardedPrivateKeyBefore, 0o600)
	identifier = commitWithStaleJournal(t, workspace, 0x34, Request{
		Operation: "connection.update",
		Changes: []Change{
			{Path: config, Contents: []byte("Host after\n"), Precondition: existing("Host before\n")},
			{Path: key, Contents: []byte(discardedPrivateKeyAfter), Precondition: existing(discardedPrivateKeyBefore)},
		},
	})
	copies := filesContaining(t, workspace, discardedPrivateKeyAfter)
	if len(copies) != 1 {
		t.Fatalf("the interrupted change staged %v, want one file", copies)
	}
	return identifier, folder, copies[0]
}

// 対象のフォルダが移動されていると、中の一時ファイルは sshc から見えない。新しい秘密鍵のことがあるので、消せたことに
// せず、名前を履歴に残す。
func TestDiscardingNamesAStagedFileItCouldNotReach(t *testing.T) {
	moves := map[string]func(t *testing.T, folder string) string{
		"renamed": func(t *testing.T, folder string) string {
			return folder + "2"
		},
		"moved away and linked": func(t *testing.T, folder string) string {
			return filepath.Join(t.TempDir(), "work")
		},
	}
	for name, destination := range moves {
		t.Run(name, func(t *testing.T) {
			workspace := newTestWorkspace(t)
			identifier, folder, staged := interruptedInFolder(t, workspace)
			moved := destination(t, folder)
			if err := os.Rename(folder, moved); err != nil {
				t.Fatal(err)
			}
			if name == "moved away and linked" {
				if err := os.Symlink(moved, folder); err != nil {
					t.Skipf("symbolic links are not available: %v", err)
				}
			}
			manager := restartedManager(t, workspace)
			if _, err := manager.Discard(identifier, allowEveryDiscard); err != nil {
				t.Fatalf("Discard = %v", err)
			}
			assertFileContents(t, filepath.Join(moved, filepath.Base(staged)), discardedPrivateKeyAfter)
			history, err := manager.History()
			if err != nil || len(history) != 1 {
				t.Fatalf("History = %#v, %v", history, err)
			}
			if !slices.Contains(history[0].Paths, staged) {
				t.Errorf("the discard noted %v, want it to name %s", history[0].Paths, staged)
			}
		})
	}
}

// フォルダを移動したあとに同じ名前のフォルダを作り直すと、フォルダはあるのに、中の一時ファイルは移動先にある。
func TestDiscardingNamesAStagedFileWhoseFolderWasMovedAndMadeAgain(t *testing.T) {
	for name, previous := range map[string]string{"replaced key": discardedPrivateKeyBefore, "new key": ""} {
		t.Run(name, func(t *testing.T) {
			workspace := newTestWorkspace(t)
			config := writeWorkspaceFile(t, workspace, "config", "Host before\n", 0o600)
			folder := filepath.Join(workspace.Root(), "work")
			if err := os.Mkdir(folder, 0o700); err != nil {
				t.Fatal(err)
			}
			key := Change{Path: filepath.Join(folder, "id_mirage"), Contents: []byte(discardedPrivateKeyAfter)}
			if previous != "" {
				writeWorkspaceFile(t, workspace, filepath.Join("work", "id_mirage"), previous, 0o600)
				key.Precondition = existing(previous)
			}
			identifier := commitWithStaleJournal(t, workspace, 0x36, Request{Operation: "connection.update", Changes: []Change{
				{Path: config, Contents: []byte("Host after\n"), Precondition: existing("Host before\n")}, key,
			}})
			staged := filesContaining(t, workspace, discardedPrivateKeyAfter)
			if err := errors.Join(os.Rename(folder, folder+"2"), os.Mkdir(folder, 0o700)); err != nil {
				t.Fatal(err)
			}

			manager := restartedManager(t, workspace)
			if _, err := manager.Discard(identifier, allowEveryDiscard); err != nil {
				t.Fatalf("Discard = %v", err)
			}
			history, err := manager.History()
			if err != nil || len(history) != 1 {
				t.Fatalf("History = %#v, %v", history, err)
			}
			if want := []string{config, key.Path, staged[0]}; !slices.Equal(history[0].Paths, want) {
				t.Errorf("the discard noted %v, want %v", history[0].Paths, want)
			}
		})
	}
}

// 取り消しは、一時ファイルを先に消してから控えを書き戻す。書き戻せずに失敗したあとの破棄で、もう消した一時ファイルを、
// 見つからないものとして知らせない。
func TestDiscardingAfterAFailedRollbackDoesNotNameTheStagedFilesItRemoved(t *testing.T) {
	workspace := newTestWorkspace(t)
	identifier, folder, _ := interruptedInFolder(t, workspace)
	config := filepath.Join(workspace.Root(), "config")
	if err := os.Remove(filepath.Join(workspace.StateDir(), backupDirectoryName, identifier, "config")); err != nil {
		t.Fatal(err)
	}
	manager := restartedManager(t, workspace)
	if err := manager.Rollback(identifier); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("Rollback = %v, want it to fail without the backup", err)
	}
	if _, err := manager.Discard(identifier, allowEveryDiscard); err != nil {
		t.Fatalf("Discard = %v", err)
	}
	history, err := manager.History()
	if want := []string{config, filepath.Join(folder, "id_mirage")}; err != nil || len(history) != 1 || !slices.Equal(history[0].Paths, want) {
		t.Fatalf("History = %#v, %v; want only %v", history, err, want)
	}
}

// ステージの途中で止まった記録は、一時ファイルの名前を持たない。移動されたフォルダには、名前の始まりを残す。
func TestDiscardingNamesTheStartOfAStagedFileTheRecordDoesNotKnow(t *testing.T) {
	workspace := newTestWorkspace(t)
	folder := filepath.Join(workspace.Root(), "work")
	if err := os.Mkdir(folder, 0o700); err != nil {
		t.Fatal(err)
	}
	key := writeWorkspaceFile(t, workspace, filepath.Join("work", "id_mirage"), discardedPrivateKeyBefore, 0o600)
	journalDirectory := filepath.Join(workspace.StateDir(), journalDirectoryName)
	journalRenames := 0
	workspace.fileSystem = stoppingBeforeRename{FileSystem: OSFileSystem{}, stop: func(newPath string) bool {
		if filepath.Dir(newPath) == journalDirectory {
			journalRenames++
		}
		return journalRenames == 2
	}}
	manager := NewManager(workspace, fixedClock(), bytes.NewReader(bytes.Repeat([]byte{0x35}, 4096)))
	if !runUntilStopped(func() {
		_, _ = manager.Commit(Request{Operation: "key.update", Changes: []Change{{Path: key, Contents: []byte(discardedPrivateKeyAfter), Precondition: existing(discardedPrivateKeyBefore)}}})
	}) {
		t.Fatal("the change was not interrupted")
	}
	workspace.fileSystem = OSFileSystem{}
	if err := os.Rename(folder, folder+"2"); err != nil {
		t.Fatal(err)
	}

	restarted := restartedManager(t, workspace)
	pending, err := restarted.Pending()
	if err != nil || len(pending) != 1 {
		t.Fatalf("Pending = %#v, %v", pending, err)
	}
	if _, err := restarted.Discard(pending[0].ID, allowEveryDiscard); err != nil {
		t.Fatalf("Discard = %v", err)
	}
	history, err := restarted.History()
	if err != nil || len(history) != 1 {
		t.Fatalf("History = %#v, %v", history, err)
	}
	if want := filepath.Join(folder, temporaryPrefix+pending[0].ID+"-*"); !slices.Contains(history[0].Paths, want) {
		t.Errorf("the discard noted %v, want it to name %s", history[0].Paths, want)
	}
}

// stoppingBeforeRename は、stop が真を返した rename の手前でプロセスを止める。
type stoppingBeforeRename struct {
	FileSystem
	stop func(newPath string) bool
}

func (f stoppingBeforeRename) Rename(oldPath, newPath string) error {
	if f.stop(newPath) {
		panic(processStopped{})
	}
	return f.FileSystem.Rename(oldPath, newPath)
}

// 移動していないフォルダの一時ファイルは消せているので、履歴には対象のファイルだけが残る。
func TestDiscardingNotesOnlyTheFilesWhenEveryStagedFileWasRemoved(t *testing.T) {
	workspace := newTestWorkspace(t)
	identifier, config, key := interruptedThenEdited(t, workspace)
	manager := restartedManager(t, workspace)
	if _, err := manager.Discard(identifier, allowEveryDiscard); err != nil {
		t.Fatal(err)
	}
	if history, err := manager.History(); err != nil || len(history) != 1 || !slices.Equal(history[0].Paths, []string{config, key}) {
		t.Fatalf("History = %#v, %v; want only the files of the change", history, err)
	}
}

// 破棄できない変更の記録に破棄の印があれば、sshc の書いたものではない。起動時の片付けが控えを消さないよう、読むときに断る。
func TestARecordThatCannotBeDiscardedIsRefusedWhenItIsMarkedAsDiscarding(t *testing.T) {
	workspace := newTestWorkspace(t)
	identifier, _, _ := interruptedThenEdited(t, workspace)
	path := filepath.Join(workspace.StateDir(), journalDirectoryName, identifier+".json")
	manager := restartedManager(t, workspace)
	record, _, err := manager.readPendingRecord(identifier)
	if err != nil {
		t.Fatal(err)
	}
	record.Status, record.Atomic, record.DiscardBackups = statusDiscarding, true, true
	if err := manager.writeRecord(path, record); err != nil {
		t.Fatal(err)
	}
	if err := manager.FinishInterruptedDiscards(allowEveryDiscard); !errors.Is(err, ErrInvalidJournal) {
		t.Fatalf("FinishInterruptedDiscards = %v, want ErrInvalidJournal", err)
	}
	if kept := filesContaining(t, workspace, "Host before\n"); len(kept) != 1 {
		t.Errorf("the previous contents are in %v, want the backup to remain", kept)
	}
}

func TestDiscardingAnUnknownChangeIsRefused(t *testing.T) {
	workspace := newTestWorkspace(t)
	if _, err := restartedManager(t, workspace).Discard("20260805T120000.000-aabbccdd", allowEveryDiscard); !errors.Is(err, ErrUnknownTransaction) {
		t.Fatalf("Discard = %v, want ErrUnknownTransaction", err)
	}
}

// 画面は、破棄の履歴のパスから、確かめられなかった一時ファイルを名前の始まりで見分ける。ここの名前を変えたら、画面も
// 同じ変更で直す。
func TestTheScreenKnowsTheStartOfATemporaryFileName(t *testing.T) {
	source, err := os.ReadFile(filepath.Join("..", "..", "web", "src", "history", "leftoverTemporaryFiles.ts"))
	if err != nil {
		t.Fatal(err)
	}
	if want := `const temporaryPrefix = "` + temporaryPrefix + `";`; !strings.Contains(string(source), want) {
		t.Errorf("leftoverTemporaryFiles.ts does not contain %q", want)
	}
}
