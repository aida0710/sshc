package storage

import (
	"bytes"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// このファイルは、~/.ssh への書き込みのトランザクションが「どこでプロセスが止まっても、復旧のあとは
// 対象が全部変更前か全部変更後のどちらかになる」ことを、本物のコードで確かめる。
//
// 止まる位置は、FileSystem の変更の操作（ディレクトリの作成、一時ファイルの書き込み、rename、削除）の
// 手前のすべてである。止まったあとの復旧は、アプリケーションと同じく Pending を読み、完了か巻き戻しを
// 選ぶ。復旧の途中でもう一度止まる場合も、復旧の操作のすべての位置について確かめる。
//
// 前提: FileSystem の1回の呼び出しは、途中で止まらず、終わったものはディスクに残る（OSFileSystem は
// 一時ファイルを fsync してから rename し、ディレクトリも fsync する）。止まったあとは、そのプロセスの
// どの処理もディスクを変えない。
//
// 使い方と、壊れたときの読み方は .claude/skills/verify-storage-crash-recovery/SKILL.md にある。

// crashRecoveryExhaustiveEnvironment を 1 にすると、復旧の途中でもう一度止まる場合も確かめる。
// 数千回トランザクションを流すので、ふだんの make test には入れない。
const crashRecoveryExhaustiveEnvironment = "SSHC_STORAGE_CRASH_EXHAUSTIVE"

// processStopped は、crashBudget がプロセスを止めたことを表す panic の値である。
type processStopped struct{}

// errProcessStopped は、止まったあとに届いた変更の操作が返すエラーである。panic で巻き戻る途中の
// defer が呼ぶもので、本当のプロセスではそもそも実行されない。
var errProcessStopped = errors.New("the process has stopped")

// crashBudget は、変更の操作をいくつ通したらプロセスを止めるかを持つ。
type crashBudget struct {
	// limit は、止まる前に通す変更の操作の数である。負なら止めない。
	limit   int
	used    int
	stopped bool
}

func (budget *crashBudget) step() error {
	if budget.stopped {
		return errProcessStopped
	}
	if budget.limit >= 0 && budget.used == budget.limit {
		budget.stopped = true
		panic(processStopped{})
	}
	budget.used++
	return nil
}

// stoppingFileSystem は、crashBudget に従って、変更の操作の手前でプロセスを止める。読む操作は止めない。
// WriteAtomic を持たないので、記録の書き込みは一時ファイルと rename の2つの操作に分かれ、その間でも
// 止まる。
type stoppingFileSystem struct {
	FileSystem
	budget *crashBudget
}

func (f stoppingFileSystem) MkdirAll(path string, permission fs.FileMode) error {
	if err := f.budget.step(); err != nil {
		return err
	}
	return f.FileSystem.MkdirAll(path, permission)
}

func (f stoppingFileSystem) WriteTemp(directory, prefix string, permission fs.FileMode, contents []byte) (string, error) {
	if err := f.budget.step(); err != nil {
		return "", err
	}
	return f.FileSystem.WriteTemp(directory, prefix, permission, contents)
}

func (f stoppingFileSystem) StageFile(request StageRequest) (*StagedFile, error) {
	if err := f.budget.step(); err != nil {
		return nil, err
	}
	return f.FileSystem.StageFile(request)
}

func (f stoppingFileSystem) Rename(oldPath, newPath string) error {
	if err := f.budget.step(); err != nil {
		return err
	}
	return f.FileSystem.Rename(oldPath, newPath)
}

func (f stoppingFileSystem) MovePrivate(oldPath, newPath string) error {
	if err := f.budget.step(); err != nil {
		return err
	}
	return f.FileSystem.MovePrivate(oldPath, newPath)
}

func (f stoppingFileSystem) Remove(path string) error {
	if err := f.budget.step(); err != nil {
		return err
	}
	return f.FileSystem.Remove(path)
}

// runUntilStopped は、run を流し、プロセスが止まったかを返す。止まった以外の panic はそのまま投げる。
func runUntilStopped(run func()) (stopped bool) {
	defer func() {
		if recovered := recover(); recovered != nil {
			if _, ok := recovered.(processStopped); !ok {
				panic(recovered)
			}
			stopped = true
		}
	}()
	run()
	return false
}

// crashCommitMode は、確かめるトランザクションの種類である。アプリケーションが使う3つの入口に当たる。
type crashCommitMode struct {
	name   string
	commit func(*Manager, Request) (Result, error)
	// accepts は、この入口が受け付ける要求かを、入口と同じ検査で答える。受け付けない要求は、止まる
	// 前に断られて何も書かないので、確かめる場合に入れない。
	accepts func(Request) error
	discard bool
}

func acceptsEveryRequest(Request) error { return nil }

var crashCommitModes = []crashCommitMode{
	{name: "commit", commit: (*Manager).Commit, accepts: acceptsEveryRequest},
	{name: "atomic", commit: (*Manager).CommitAtomic, accepts: validateAtomicRequest},
	{name: "atomic-discard-backups", commit: (*Manager).CommitAtomicDiscardBackups, accepts: validateDiscardBackupsRequest, discard: true},
}

// crashScenario は、変更前のワークスペースと、そこへの1つの要求である。
type crashScenario struct {
	name    string
	prepare func(t *testing.T, workspace *Workspace) Request
}

func digestOf(contents string) string { return Digest([]byte(contents)) }

func existing(contents string) Precondition {
	return Precondition{Exists: true, Digest: digestOf(contents)}
}

var crashScenarios = []crashScenario{
	{name: "two replacements", prepare: func(t *testing.T, workspace *Workspace) Request {
		first := writeWorkspaceFile(t, workspace, "first.conf", "Host r100\n", 0o600)
		second := writeWorkspaceFile(t, workspace, "second.conf", "Host mirage\n", 0o600)
		return Request{Operation: "config.save", Changes: []Change{
			{Path: first, Contents: []byte("Host r100\n  Port 2222\n"), Precondition: existing("Host r100\n")},
			{Path: second, Contents: []byte("Host mirage\n  User ops\n"), Precondition: existing("Host mirage\n")},
		}}
	}},
	{name: "replacement and new file", prepare: func(t *testing.T, workspace *Workspace) Request {
		first := writeWorkspaceFile(t, workspace, "first.conf", "Host pelican\n", 0o600)
		return Request{Operation: "config.save", Changes: []Change{
			{Path: first, Contents: []byte("Host pelican\n  Port 2200\n"), Precondition: existing("Host pelican\n")},
			{Path: filepath.Join(workspace.Root(), "added.conf"), Contents: []byte("Host dunlin\n")},
		}}
	}},
	{name: "replacement and unchanged contents", prepare: func(t *testing.T, workspace *Workspace) Request {
		first := writeWorkspaceFile(t, workspace, "first.conf", "Host r100\n", 0o600)
		second := writeWorkspaceFile(t, workspace, "second.conf", "Host mirage\n", 0o600)
		return Request{Operation: "config.save", Changes: []Change{
			{Path: first, Contents: []byte("Host r100\n  Port 2222\n"), Precondition: existing("Host r100\n")},
			{Path: second, Contents: []byte("Host mirage\n"), Precondition: existing("Host mirage\n")},
		}}
	}},
	{name: "replacement and removal", prepare: func(t *testing.T, workspace *Workspace) Request {
		first := writeWorkspaceFile(t, workspace, "first.conf", "Host r100\n", 0o600)
		second := writeWorkspaceFile(t, workspace, "second.conf", "Host mirage\n", 0o600)
		return Request{
			Operation: "config.save",
			Changes:   []Change{{Path: first, Contents: []byte("Host r100\n  Port 2222\n"), Precondition: existing("Host r100\n")}},
			Removals:  []Removal{{Path: second, Precondition: existing("Host mirage\n"), Backup: true}},
		}
	}},
	{name: "move and replacement", prepare: func(t *testing.T, workspace *Workspace) Request {
		first := writeWorkspaceFile(t, workspace, "first.conf", "Host r100\n", 0o600)
		second := writeWorkspaceFile(t, workspace, "second.conf", "Host mirage\n", 0o600)
		return Request{
			Operation: "config.save",
			Moves:     []Move{{From: first, To: filepath.Join(workspace.Root(), "moved.conf"), Precondition: existing("Host r100\n")}},
			Changes:   []Change{{Path: second, Contents: []byte("Host mirage\n  User ops\n"), Precondition: existing("Host mirage\n")}},
		}
	}},
	{name: "new folder and final marker", prepare: func(t *testing.T, workspace *Workspace) Request {
		marker := writeWorkspaceFile(t, workspace, "marker.conf", "generation 1\n", 0o600)
		folder := filepath.Join(workspace.Root(), "conf.d", "pelican")
		return Request{
			Operation:    "config.save",
			Directories:  []DirectoryCreate{{Path: folder}},
			Changes:      []Change{{Path: filepath.Join(folder, "host.conf"), Contents: []byte("Host pelican\n")}},
			FinalChanges: []Change{{Path: marker, Contents: []byte("generation 2\n"), Precondition: existing("generation 1\n")}},
		}
	}},
}

// workspaceState は、ワークスペースのうち、sshc の状態のフォルダ（記録と控え）を除いた中身である。
// 一時ファイルの残りも、ここに現れる。
type workspaceState map[string]string

func readWorkspaceState(t *testing.T, workspace *Workspace) workspaceState {
	t.Helper()
	state := workspaceState{}
	stateDirectory := filepath.Clean(workspace.StateDir())
	err := filepath.WalkDir(workspace.Root(), func(path string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if filepath.Clean(path) == stateDirectory {
			return filepath.SkipDir
		}
		relative, err := filepath.Rel(workspace.Root(), path)
		if err != nil {
			return err
		}
		info, err := entry.Info()
		if err != nil {
			return err
		}
		if entry.IsDir() {
			state[relative] = "folder"
			return nil
		}
		contents, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		state[relative] = fmt.Sprintf("%v %q", info.Mode().Perm()&0o700, contents)
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return state
}

func (state workspaceState) String() string {
	names := make([]string, 0, len(state))
	for name := range state {
		names = append(names, name)
	}
	slices.Sort(names)
	lines := make([]string, 0, len(names))
	for _, name := range names {
		lines = append(lines, name+": "+state[name])
	}
	return strings.Join(lines, "\n")
}

func sameWorkspaceState(left, right workspaceState) bool {
	if len(left) != len(right) {
		return false
	}
	for name, value := range left {
		if right[name] != value {
			return false
		}
	}
	return true
}

// recoveryChoice は、中断した変更を完了も巻き戻しもできるときに、どちらを選ぶかである。履歴の画面では
// ユーザーが選ぶので、両方を確かめる。
type recoveryChoice string

const (
	preferComplete recoveryChoice = "complete"
	preferRollback recoveryChoice = "rollback"
)

// maximumRecoveryRounds は、1回の復旧で片付ける記録の数の上限である。トランザクションは1つなので、
// これを超えるのは、片付けたはずの記録が残り続けるときだけである。
const maximumRecoveryRounds = 4

// recoverEveryPending は、アプリケーションと同じく Pending を読み、記録を1つずつ完了か巻き戻しで
// 片付ける。最後に選んだ向きを返す（何も無ければ ""）。
func recoverEveryPending(manager *Manager, choice recoveryChoice) (recoveryChoice, error) {
	var last recoveryChoice
	for range maximumRecoveryRounds {
		pending, err := manager.Pending()
		if err != nil {
			return last, fmt.Errorf("pending: %w", err)
		}
		if len(pending) == 0 {
			return last, nil
		}
		item := pending[0]
		switch {
		case item.CanComplete && (choice == preferComplete || !item.CanRollback):
			last = preferComplete
			err = manager.Complete(item.ID)
		case item.CanRollback:
			last = preferRollback
			err = manager.Rollback(item.ID)
		default:
			return last, fmt.Errorf("the interrupted %s (status %s, committed %d) can neither be completed nor rolled back", item.Operation, item.Status, item.Committed)
		}
		if err != nil {
			return last, fmt.Errorf("%s: %w", last, err)
		}
	}
	return last, errors.New("an interrupted transaction stays pending after it was recovered")
}

// crashRun は、1つの場合（種類、要求、止まる位置、復旧の選び方と、復旧の中で止まる位置）である。
type crashRun struct {
	mode     crashCommitMode
	scenario crashScenario
	// commitLimit と recoveryLimit は、止まる前に通す変更の操作の数である。負なら止めない。
	commitLimit   int
	recoveryLimit int
	choice        recoveryChoice
}

// crashOutcome は、1つの場合を流した結果である。
type crashOutcome struct {
	// refused は、入口がこの要求を受け付けないことである。そのときほかの値は空である。
	refused               bool
	before, after         workspaceState
	commitOperations      int
	recoveryOperations    int
	commitStopped         bool
	recoveryStopped       bool
	direction             recoveryChoice
	recoveryErr, finalErr error
}

func newCrashManager(workspace *Workspace, mode crashCommitMode, budget *crashBudget) *Manager {
	// 前の Manager はもう使わないので、同じ Workspace の FileSystem を差し替える。
	workspace.fileSystem = stoppingFileSystem{FileSystem: OSFileSystem{}, budget: budget}
	manager := NewManager(workspace, fixedClock(), bytes.NewReader(bytes.Repeat([]byte{0x5a}, 4096)))
	if !mode.discard {
		// 動いているアプリケーションの控えは暗号文なので、巻き戻しも暗号文から読む。
		manager.Seal = sealForTest
		manager.Unseal = unsealForTest
	}
	return manager
}

func (run crashRun) execute(t *testing.T) crashOutcome {
	t.Helper()
	workspace := newTestWorkspace(t)
	request := run.scenario.prepare(t, workspace)
	if run.mode.accepts(request) != nil {
		return crashOutcome{refused: true}
	}
	outcome := crashOutcome{before: readWorkspaceState(t, workspace)}

	commitBudget := &crashBudget{limit: run.commitLimit}
	commitManager := newCrashManager(workspace, run.mode, commitBudget)
	outcome.commitStopped = runUntilStopped(func() {
		if _, err := run.mode.commit(commitManager, request); err != nil {
			t.Fatalf("the commit failed without stopping: %v", err)
		}
	})
	outcome.commitOperations = commitBudget.used

	// 止まったプロセスのメモリは無くなる。復旧は、新しい Manager がディスクだけを読んで行う。
	recoveryBudget := &crashBudget{limit: run.recoveryLimit}
	recoveryManager := newCrashManager(workspace, run.mode, recoveryBudget)
	outcome.recoveryStopped = runUntilStopped(func() {
		outcome.direction, outcome.recoveryErr = recoverEveryPending(recoveryManager, run.choice)
	})
	outcome.recoveryOperations = recoveryBudget.used
	if outcome.recoveryStopped {
		// 復旧の途中で止まったら、もう一度起動して最後まで片付ける。
		finalManager := newCrashManager(workspace, run.mode, &crashBudget{limit: -1})
		var direction recoveryChoice
		direction, outcome.finalErr = recoverEveryPending(finalManager, run.choice)
		if direction != "" {
			outcome.direction = direction
		}
	}
	outcome.after = readWorkspaceState(t, workspace)
	return outcome
}

// crashRunName は、場合を、失敗のメッセージから流し直せる名前にする。
func (run crashRun) String() string {
	return fmt.Sprintf("%s/%s/stop-commit-at-%d/%s/stop-recovery-at-%d", run.mode.name, run.scenario.name, run.commitLimit, run.choice, run.recoveryLimit)
}

// checkCrashOutcome は、1つの場合の結果が守るべきことを確かめる。want は止まらずに終えたときの中身である。
func checkCrashOutcome(t *testing.T, run crashRun, outcome crashOutcome, want workspaceState) {
	t.Helper()
	if outcome.recoveryErr != nil {
		t.Errorf("%s: recovery failed: %v", run, outcome.recoveryErr)
		return
	}
	if outcome.finalErr != nil {
		t.Errorf("%s: recovery after the second stop failed: %v", run, outcome.finalErr)
		return
	}
	switch {
	case outcome.direction == preferComplete && !sameWorkspaceState(outcome.after, want):
		t.Errorf("%s: completing the interrupted change did not leave the new contents\nwant:\n%v\ngot:\n%v", run, want, outcome.after)
	case outcome.direction == preferRollback && !sameWorkspaceState(outcome.after, outcome.before):
		t.Errorf("%s: rolling back the interrupted change did not leave the old contents\nwant:\n%v\ngot:\n%v", run, outcome.before, outcome.after)
	case outcome.direction == "" && !sameWorkspaceState(outcome.after, outcome.before) && !sameWorkspaceState(outcome.after, want):
		t.Errorf("%s: with nothing left to recover, the workspace is neither the old nor the new contents\nold:\n%v\nnew:\n%v\ngot:\n%v", run, outcome.before, want, outcome.after)
	}
}

func TestATransactionStoppedAnywhereRecoversToTheOldOrTheNewContents(t *testing.T) {
	exhaustive := os.Getenv(crashRecoveryExhaustiveEnvironment) == "1"
	checked := 0
	for _, mode := range crashCommitModes {
		for _, scenario := range crashScenarios {
			complete := crashRun{mode: mode, scenario: scenario, commitLimit: -1, recoveryLimit: -1, choice: preferComplete}
			finished := complete.execute(t)
			if finished.refused {
				continue
			}
			if finished.commitStopped || finished.direction != "" {
				t.Fatalf("%s: the commit without a stop left something to recover", complete)
			}
			for commitLimit := range finished.commitOperations {
				for _, choice := range []recoveryChoice{preferComplete, preferRollback} {
					run := crashRun{mode: mode, scenario: scenario, commitLimit: commitLimit, recoveryLimit: -1, choice: choice}
					outcome := run.execute(t)
					checkCrashOutcome(t, run, outcome, finished.after)
					checked++
					if !exhaustive {
						continue
					}
					for recoveryLimit := range outcome.recoveryOperations {
						nested := run
						nested.recoveryLimit = recoveryLimit
						checkCrashOutcome(t, nested, nested.execute(t), finished.after)
						checked++
					}
				}
			}
		}
	}
	t.Logf("checked %d stop positions (exhaustive: %v)", checked, exhaustive)
}
