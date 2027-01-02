package storage

import (
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"testing"
)

// このファイルは、記録の破棄（Discard）が「どこでプロセスが止まっても、対象のファイルを変えず、破棄のあとに控えと
// 一時ファイルを残さず、次の変更を保存できるようにする」ことを、crash_recovery_test.go と同じ止め方で確かめる。

// discardCrashRun は、1つの場合（種類、要求、コミットが止まる位置、破棄が止まる位置）である。
type discardCrashRun struct {
	mode     crashCommitMode
	scenario crashScenario
	// commitLimit と discardLimit は、止まる前に通す変更の操作の数である。discardLimit が負なら、破棄は止めない。
	commitLimit  int
	discardLimit int
	// editedOutside は、中断のあとに対象のファイルを外から書き換えた場合である。
	editedOutside bool
	// before は、変更を始める前の中身である。
	before workspaceState
}

func (run discardCrashRun) String() string {
	return fmt.Sprintf("%s/%s/stop-commit-at-%d/edited-%v/stop-discard-at-%d", run.mode.name, run.scenario.name, run.commitLimit, run.editedOutside, run.discardLimit)
}

// interruption は、止まった変更と、破棄の前のファイルである。
type interruption struct {
	workspace *Workspace
	pending   Pending
	// files は、破棄の前の対象のファイル（一時ファイルを除く）である。破棄はこれを変えない。
	files workspaceState
}

// interrupt は、コミットを commitLimit で止める。記録が残らなかったら false を返す。
func (run discardCrashRun) interrupt(t *testing.T) (interruption, bool) {
	t.Helper()
	workspace := newTestWorkspace(t)
	request := run.scenario.prepare(t, workspace)
	commitManager := newCrashManager(workspace, run.mode, &crashBudget{limit: run.commitLimit})
	runUntilStopped(func() { _, _ = run.mode.commit(commitManager, request) })
	pending, err := newCrashManager(workspace, run.mode, &crashBudget{limit: -1}).Pending()
	if err != nil {
		t.Fatalf("%s: pending: %v", run, err)
	}
	if len(pending) == 0 {
		return interruption{}, false
	}
	if run.editedOutside {
		writeWorkspaceFile(t, workspace, "first.conf", "edited by hand\n", 0o600)
	}
	files := maps.Clone(readWorkspaceState(t, workspace))
	maps.DeleteFunc(files, func(name, _ string) bool { return IsTemporaryName(filepath.Base(name)) })
	return interruption{workspace: workspace, pending: pending[0], files: files}, true
}

// checkDiscarded は、終わった破棄のあとの状態を確かめる。
func (run discardCrashRun) checkDiscarded(t *testing.T, stopped interruption) {
	t.Helper()
	if after := readWorkspaceState(t, stopped.workspace); !sameWorkspaceState(after, stopped.files) {
		t.Errorf("%s: the discard changed the files\nwant:\n%v\ngot:\n%v", run, stopped.files, after)
	}
	backups := filepath.Join(stopped.workspace.StateDir(), backupDirectoryName, stopped.pending.ID)
	if _, err := os.Lstat(backups); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("%s: the backups remain: %v", run, err)
	}
	manager := newCrashManager(stopped.workspace, run.mode, &crashBudget{limit: -1})
	history, err := manager.History()
	if err != nil {
		t.Errorf("%s: history: %v", run, err)
	}
	if len(history) != 1 || history[0].Operation != OperationDiscard {
		t.Errorf("%s: the history is %#v, want the discard noted once", run, history)
	}
	next := Change{Path: filepath.Join(stopped.workspace.Root(), "next.conf"), Contents: []byte("Host next\n")}
	if _, err := manager.Commit(Request{Operation: "config.save", Changes: []Change{next}}); err != nil {
		t.Errorf("%s: the next change was refused: %v", run, err)
	}
}

// check は、破棄を discardLimit で止め、残ったものから破棄を終えられることを確かめる。破棄が通した変更の操作の数を返す。
func (run discardCrashRun) check(t *testing.T) int {
	t.Helper()
	stopped, interrupted := run.interrupt(t)
	if !interrupted {
		return 0
	}
	budget := &crashBudget{limit: run.discardLimit}
	discarding := newCrashManager(stopped.workspace, run.mode, budget)
	var discardErr error
	if runUntilStopped(func() { _, discardErr = discarding.Discard(stopped.pending.ID, allowEveryDiscard) }) {
		run.checkRestart(t, stopped)
		return budget.used
	}
	if discardErr != nil {
		t.Fatalf("%s: discard: %v", run, discardErr)
	}
	run.checkDiscarded(t, stopped)
	return budget.used
}

// checkRestart は、途中で止まった破棄のあとに起動し直した場合を確かめる。破棄を始めた印を書いたあとなら、起動の
// ときの片付けが破棄を終える。書く前なら、記録は元のまま残る。
func (run discardCrashRun) checkRestart(t *testing.T, stopped interruption) {
	t.Helper()
	restarted := newCrashManager(stopped.workspace, run.mode, &crashBudget{limit: -1})
	run.checkHalfDiscardedIsNotRecovered(t, restarted)
	if err := restarted.FinishInterruptedDiscards(allowEveryDiscard); err != nil {
		t.Fatalf("%s: finishing the discard at the next start: %v", run, err)
	}
	remaining, err := restarted.Pending()
	if err != nil {
		t.Fatalf("%s: pending after the start: %v", run, err)
	}
	switch {
	case len(remaining) == 0:
		run.checkDiscarded(t, stopped)
	case remaining[0].Discarding:
		t.Errorf("%s: the started discard was not finished", run)
	case !run.editedOutside:
		run.checkStillRollsBack(t, restarted)
	default:
		// 書き換えられた変更は取り消せない。始まらなかった破棄を、もう一度選べば終えられる。
		if _, err := restarted.Discard(stopped.pending.ID, allowEveryDiscard); err != nil {
			t.Fatalf("%s: repeating a discard that never started: %v", run, err)
		}
		run.checkDiscarded(t, stopped)
	}
}

// checkStoppedFinish は、途中で止まった破棄を終える起動が、finishLimit でもう一度止まった場合を確かめる。起動の片付けが
// 止まらずに終わったら false を返す。
func (run discardCrashRun) checkStoppedFinish(t *testing.T, finishLimit int) bool {
	t.Helper()
	stopped, interrupted := run.interrupt(t)
	if !interrupted {
		return false
	}
	discarding := newCrashManager(stopped.workspace, run.mode, &crashBudget{limit: run.discardLimit})
	runUntilStopped(func() { _, _ = discarding.Discard(stopped.pending.ID, allowEveryDiscard) })
	finishing := newCrashManager(stopped.workspace, run.mode, &crashBudget{limit: finishLimit})
	if !runUntilStopped(func() { _ = finishing.FinishInterruptedDiscards(allowEveryDiscard) }) {
		return false
	}
	restarted := newCrashManager(stopped.workspace, run.mode, &crashBudget{limit: -1})
	run.checkHalfDiscardedIsNotRecovered(t, restarted)
	if err := restarted.FinishInterruptedDiscards(allowEveryDiscard); err != nil {
		t.Fatalf("%s: finishing at the start after one that stopped at %d: %v", run, finishLimit, err)
	}
	run.checkDiscarded(t, stopped)
	return true
}

// checkHalfDiscardedIsNotRecovered は、控えの一部だけが残る記録を、完了も巻き戻しもさせないことを確かめる。
func (run discardCrashRun) checkHalfDiscardedIsNotRecovered(t *testing.T, manager *Manager) {
	t.Helper()
	pending, err := manager.Pending()
	if err != nil {
		t.Fatalf("%s: pending: %v", run, err)
	}
	if len(pending) == 0 || !pending[0].Discarding {
		return
	}
	if pending[0].CanComplete || pending[0].CanRollback {
		t.Errorf("%s: a half-discarded change is offered for recovery: %#v", run, pending[0])
	}
	if err := manager.Complete(pending[0].ID); err == nil {
		t.Errorf("%s: a half-discarded change was completed", run)
	}
	if err := manager.Rollback(pending[0].ID); err == nil {
		t.Errorf("%s: a half-discarded change was rolled back", run)
	}
}

// checkStillRollsBack は、始まらなかった破棄のあとも、いつもの巻き戻しで変更前に戻ることを確かめる。
func (run discardCrashRun) checkStillRollsBack(t *testing.T, manager *Manager) {
	t.Helper()
	if _, err := recoverEveryPending(manager, preferRollback); err != nil {
		t.Errorf("%s: recovering a change whose discard never started: %v", run, err)
	}
	if after := readWorkspaceState(t, manager.workspace); !sameWorkspaceState(after, run.before) {
		t.Errorf("%s: rolling back after the discard never started did not leave the old contents\nwant:\n%v\ngot:\n%v", run, run.before, after)
	}
}

// firstWrittenStop は、書き終えたファイルがはじめて現れる中断の位置を返す。控えを失うと巻き戻しで新旧が混ざるのは、
// 書き終えたファイルがある記録だけなので、1か所だけ確かめるならここにする。
func (run discardCrashRun) firstWrittenStop(t *testing.T, operations int) []int {
	t.Helper()
	for limit := range operations {
		run.commitLimit = limit
		stopped, interrupted := run.interrupt(t)
		if interrupted && stopped.pending.Status == statusStaged && stopped.pending.Committed > 0 {
			return []int{limit}
		}
	}
	return nil
}

func (run discardCrashRun) everyStop(_ *testing.T, operations int) []int {
	stops := make([]int, operations)
	for limit := range stops {
		stops[limit] = limit
	}
	return stops
}

// discardCrashRuns は、確かめる中断の場合を返す。commitStops は、要求ごとに、コミットを止める位置を選ぶ。控えを捨てる
// 入口の記録は破棄できないので、含めない。
func discardCrashRuns(t *testing.T, commitStops func(discardCrashRun, *testing.T, int) []int) []discardCrashRun {
	t.Helper()
	var runs []discardCrashRun
	for _, mode := range crashCommitModes {
		if mode.discard {
			continue
		}
		for _, scenario := range crashScenarios {
			finished := crashRun{mode: mode, scenario: scenario, commitLimit: -1, recoveryLimit: -1, choice: preferComplete}.execute(t)
			if finished.refused {
				continue
			}
			run := discardCrashRun{mode: mode, scenario: scenario, discardLimit: -1, before: finished.before}
			for _, limit := range commitStops(run, t, finished.commitOperations) {
				run.commitLimit = limit
				runs = append(runs, run)
			}
		}
	}
	return runs
}

func TestADiscardStoppedAnywhereKeepsTheFilesAndFinishesAtTheNextStart(t *testing.T) {
	commitStops := discardCrashRun.firstWrittenStop
	if os.Getenv(crashRecoveryExhaustiveEnvironment) == "1" {
		commitStops = discardCrashRun.everyStop
	}
	checked := 0
	for _, run := range discardCrashRuns(t, commitStops) {
		for _, editedOutside := range []bool{false, true} {
			run.editedOutside, run.discardLimit = editedOutside, -1
			operations := run.check(t)
			for discardLimit := range operations {
				run.discardLimit = discardLimit
				run.check(t)
			}
			checked += operations + 1
		}
	}
	t.Logf("checked %d stop positions", checked)
}

// 起動時の片付けは、途中で止まった破棄の続きである。そこでもう一度止まっても、次の起動が終える。
func TestFinishingADiscardAtTheStartMayStopAnywhereAndTheNextStartFinishesIt(t *testing.T) {
	checked := 0
	for _, run := range discardCrashRuns(t, discardCrashRun.firstWrittenStop) {
		simplest := run.mode.name == crashCommitModes[0].name && run.scenario.name == crashScenarios[0].name
		if !simplest && os.Getenv(crashRecoveryExhaustiveEnvironment) != "1" {
			// 起動時の片付けは、入口と要求の形によらず同じ処理である。ふだんの make test では1つだけ確かめる。
			continue
		}
		run.editedOutside = true
		for discardLimit := range run.check(t) {
			run.discardLimit = discardLimit
			for finishLimit := 0; run.checkStoppedFinish(t, finishLimit); finishLimit++ {
				checked++
			}
		}
	}
	if checked == 0 {
		t.Fatal("no discard was left for the start to finish")
	}
	t.Logf("checked %d stop positions", checked)
}
