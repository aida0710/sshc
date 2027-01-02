package storage

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

// 確認の画面は、どのファイルが中断のあとに書き換えられたかを見せる。判定できないファイルが1つあっても、ほかのファイルの
// 状態は返す。
func TestPendingRecoverySaysWhichStateEachFileIsIn(t *testing.T) {
	workspace := newTestWorkspace(t)
	written := writeWorkspaceFile(t, workspace, "10-written.conf", "Host before\n", 0o600)
	edited := writeWorkspaceFile(t, workspace, "20-edited.conf", "Host before\n", 0o600)
	waiting := writeWorkspaceFile(t, workspace, "30-waiting.conf", "Host before\n", 0o600)
	unchanged := writeWorkspaceFile(t, workspace, "40-unchanged.conf", "{}\n", 0o600)
	unchangedThenEdited := writeWorkspaceFile(t, workspace, "50-unchanged.conf", "{}\n", 0o600)
	moved := writeWorkspaceFile(t, workspace, "60-moved.conf", "Host mirage\n", 0o600)
	after := func(path string) Change {
		return Change{Path: path, Contents: []byte("Host after\n"), Precondition: existing("Host before\n")}
	}
	same := func(path string) Change {
		return Change{Path: path, Contents: []byte("{}\n"), Precondition: existing("{}\n")}
	}
	movedTo := filepath.Join(workspace.Root(), "61-moved.conf")
	identifier := commitWithStaleJournal(t, workspace, 0x41, Request{
		Operation: "config.move",
		Moves:     []Move{{From: moved, To: movedTo, Precondition: existing("Host mirage\n")}},
		Changes:   []Change{after(written), after(edited), after(waiting), same(unchanged), same(unchangedThenEdited)},
	})
	// written だけを書き終えて止まっている。
	for path, contents := range map[string]string{edited: "edited by hand\n", unchangedThenEdited: "edited by hand\n"} {
		if err := os.WriteFile(path, []byte(contents), 0o600); err != nil {
			t.Fatal(err)
		}
	}

	recovery, err := restartedManager(t, workspace).PendingRecovery(identifier)
	if err != nil {
		t.Fatal(err)
	}
	if recovery.CanComplete || recovery.CanRollback || !recovery.CanDiscard {
		t.Errorf("PendingRecovery = %#v, want only the discard to be possible", recovery)
	}
	states := map[string]TargetState{}
	for _, target := range recovery.Targets {
		states[target.Path] = target.State
		if target.Path == moved && target.Target != movedTo {
			t.Errorf("the move goes to %q, want %q", target.Target, movedTo)
		}
	}
	for path, want := range map[string]TargetState{
		moved: TargetBefore, written: TargetAfter, edited: TargetChanged, waiting: TargetBefore,
		unchanged: TargetBefore, unchangedThenEdited: TargetChanged,
	} {
		if states[path] != want {
			t.Errorf("%s = %q, want %q", filepath.Base(path), states[path], want)
		}
	}
}

// 削除が済んだファイルの中身は控えにしか無いので、画面は、済んだ移動と削除を、書き終えたものとして見分けられる必要がある。
func TestPendingRecoverySeesAFinishedMoveAndRemovalAsWritten(t *testing.T) {
	workspace := newTestWorkspace(t)
	changed := writeWorkspaceFile(t, workspace, "10-changed.conf", "Host before\n", 0o600)
	moved := writeWorkspaceFile(t, workspace, "20-moved.conf", "Host mirage\n", 0o600)
	removed := writeWorkspaceFile(t, workspace, "30-removed.conf", "Host dunlin\n", 0o600)
	movedTo := filepath.Join(workspace.Root(), "21-moved.conf")
	identifier := commitWithStaleJournal(t, workspace, 0x44, Request{
		Operation: "config.move",
		Changes:   []Change{{Path: changed, Contents: []byte("Host after\n"), Precondition: existing("Host before\n")}},
		Moves:     []Move{{From: moved, To: movedTo, Precondition: existing("Host mirage\n")}},
		Removals:  []Removal{{Path: removed, Precondition: existing("Host dunlin\n"), Backup: true}},
	})
	// changed だけを書き終えて止まっている。移動と削除が済んだ姿は手で作る。
	if err := errors.Join(os.Rename(moved, movedTo), os.Remove(removed)); err != nil {
		t.Fatal(err)
	}

	recovery, err := restartedManager(t, workspace).PendingRecovery(identifier)
	if err != nil || len(recovery.Targets) != 3 {
		t.Fatalf("PendingRecovery = %#v, %v", recovery, err)
	}
	for _, target := range recovery.Targets {
		if target.State != TargetAfter {
			t.Errorf("%s (%s) = %q, want %q", filepath.Base(target.Path), target.Action, target.State, TargetAfter)
		}
	}
}

func TestPendingRecoveryOffersTheUsualChoicesWhileTheFilesAreUntouched(t *testing.T) {
	workspace := newTestWorkspace(t)
	first := writeWorkspaceFile(t, workspace, "first.conf", "Host before\n", 0o600)
	second := writeWorkspaceFile(t, workspace, "second.conf", "Host before\n", 0o600)
	identifier := commitWithStaleJournal(t, workspace, 0x42, Request{Operation: "config.save", Changes: []Change{
		{Path: first, Contents: []byte("Host after\n"), Precondition: existing("Host before\n")},
		{Path: second, Contents: []byte("Host after\n"), Precondition: existing("Host before\n")},
	}})

	recovery, err := restartedManager(t, workspace).PendingRecovery(identifier)
	if err != nil || !recovery.CanComplete || !recovery.CanRollback {
		t.Fatalf("PendingRecovery = %#v, %v; want both recoveries", recovery, err)
	}
	if _, err := restartedManager(t, workspace).PendingRecovery("20260805T120000.000-aabbccdd"); !errors.Is(err, ErrUnknownTransaction) {
		t.Fatalf("PendingRecovery of an unknown change = %v, want ErrUnknownTransaction", err)
	}
}

// 2つとも書き終えたあと、1つ目だけを手で元に戻すと、どちらのファイルも変更前か変更後のとおりなのに、片付けられない。
// 戻されたファイルを、まだ書いていないファイルと見分ける。
func TestPendingRecoveryTellsARevertedFileFromOneThatWasNeverWritten(t *testing.T) {
	workspace := newTestWorkspace(t)
	same := writeWorkspaceFile(t, workspace, "10-same.conf", "{}\n", 0o600)
	reverted := writeWorkspaceFile(t, workspace, "20-reverted.conf", "Host before\n", 0o600)
	written := writeWorkspaceFile(t, workspace, "30-written.conf", "Host before\n", 0o600)
	waiting := writeWorkspaceFile(t, workspace, "40-waiting.conf", "Host before\n", 0o600)
	after := func(path string) Change {
		return Change{Path: path, Contents: []byte("Host after\n"), Precondition: existing("Host before\n")}
	}
	identifier := commitWithStaleJournal(t, workspace, 0x43, Request{Operation: "config.save", Changes: []Change{
		{Path: same, Contents: []byte("{}\n"), Precondition: existing("{}\n")},
		after(reverted), after(written), after(waiting),
	}})
	for path, contents := range map[string]string{reverted: "Host before\n", written: "Host after\n"} {
		if err := os.WriteFile(path, []byte(contents), 0o600); err != nil {
			t.Fatal(err)
		}
	}

	recovery, err := restartedManager(t, workspace).PendingRecovery(identifier)
	if err != nil || recovery.CanComplete || recovery.CanRollback {
		t.Fatalf("PendingRecovery = %#v, %v; want neither recovery", recovery, err)
	}
	want := []TargetState{TargetBefore, TargetReverted, TargetAfter, TargetBefore}
	for index, target := range recovery.Targets {
		if target.State != want[index] {
			t.Errorf("%s = %q, want %q", filepath.Base(target.Path), target.State, want[index])
		}
	}
}
