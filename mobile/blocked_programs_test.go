package mobile

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"sshc/internal/remoteengine"
	"sshc/internal/terminal"
)

const blockedProgramTestTimeout = 10 * time.Second

// onMirage は、接続名が mirage のリモートセッションである。
var onMirage = remoteengine.RunTarget{ID: "engine-1", Alias: "mirage"}

func blockedChange(sessionID string, status *terminal.ProgramStatus) terminal.BlockedProgramChange {
	return terminal.BlockedProgramChange{SessionID: sessionID, SessionAlias: "alias of " + sessionID, SessionTitle: "title of " + sessionID, Status: status}
}

// blockedHere は、このアプリのエンジンのセッションの知らせである。
func blockedHere(sessionID string, status *terminal.ProgramStatus) blockedProgram {
	return blockedProgram{change: blockedChange(sessionID, status)}
}

func TestANewerChangeOfASessionReplacesTheOneNotTaken(t *testing.T) {
	queue := newBlockedProgramQueue()
	queue.add(blockedHere("one", &terminal.ProgramStatus{State: terminal.ProgramStatusBlocked}))
	queue.add(blockedHere("two", &terminal.ProgramStatus{State: terminal.ProgramStatusBlocked}))
	queue.add(blockedHere("one", nil))

	first := queue.take()
	second := queue.take()
	if first.change.SessionID != "one" || first.change.Status != nil {
		t.Errorf("first = %+v, want one that no longer waits", first)
	}
	if second.change.SessionID != "two" || second.change.Status == nil {
		t.Errorf("second = %+v, want two that waits", second)
	}
}

func TestSessionsOfDifferentEnginesDoNotReplaceEachOther(t *testing.T) {
	queue := newBlockedProgramQueue()
	queue.add(blockedHere("one", nil))
	queue.add(blockedProgram{runTarget: onMirage, change: blockedChange("one", nil)})

	if first, second := queue.take(), queue.take(); first.runTarget != (remoteengine.RunTarget{}) || second.runTarget != onMirage {
		t.Errorf("run targets = %+v, %+v, want the change of each engine", first.runTarget, second.runTarget)
	}
}

func TestAChangeNamesTheRemoteSessionItComesFrom(t *testing.T) {
	encoded := encodeBlockedProgram(blockedProgram{runTarget: onMirage, change: blockedChange("one", nil)})
	if !strings.Contains(encoded, `"runTarget":"engine-1","runTargetAlias":"mirage"`) {
		t.Fatalf("encoded = %s, want the remote session", encoded)
	}
}

func TestTakeWaitsForAChange(t *testing.T) {
	queue := newBlockedProgramQueue()
	taken := make(chan blockedProgram, 1)
	go func() { taken <- queue.take() }()

	queue.add(blockedHere("one", nil))
	select {
	case program := <-taken:
		if program.change.SessionID != "one" {
			t.Fatalf("program = %+v, want one", program)
		}
	case <-time.After(blockedProgramTestTimeout):
		t.Fatal("take did not return the change")
	}
}

func TestAChangeEncodesWhatTheNotificationSays(t *testing.T) {
	began := time.Date(2026, time.December, 8, 9, 0, 0, 500_000_000, time.UTC)
	for _, test := range []struct {
		name   string
		status *terminal.ProgramStatus
		want   blockedProgramChangeJSON
	}{
		{
			name:   "the message goes before the title",
			status: &terminal.ProgramStatus{Kind: terminal.ProgramStatusPermission, Title: "title", Message: "approve", ChangedAt: began},
			want:   blockedProgramChangeJSON{Blocked: true, ChangedAt: "2026-12-08T09:00:00.5Z", Kind: "permission", Said: "approve"},
		},
		{
			name:   "the title stands in for a missing message",
			status: &terminal.ProgramStatus{Title: "title", ChangedAt: began},
			want:   blockedProgramChangeJSON{Blocked: true, ChangedAt: "2026-12-08T09:00:00.5Z", Said: "title"},
		},
		{name: "a program no longer waiting says nothing", want: blockedProgramChangeJSON{}},
	} {
		t.Run(test.name, func(t *testing.T) {
			var got blockedProgramChangeJSON
			if err := json.Unmarshal([]byte(encodeBlockedProgram(blockedHere("one", test.status))), &got); err != nil {
				t.Fatal(err)
			}
			test.want.SessionID, test.want.SessionAlias, test.want.SessionTitle = "one", "alias of one", "title of one"
			if got != test.want {
				t.Fatalf("encoded = %+v, want %+v", got, test.want)
			}
		})
	}
}

func TestAChangeOfAnEngineThatHasStoppedStillArrives(t *testing.T) {
	url, err := Start(t.TempDir(), t.TempDir())
	if err != nil || url == "" {
		t.Fatalf("Start = %q, %v", url, err)
	}
	if err := Stop(); err != nil {
		t.Fatalf("Stop = %v", err)
	}

	blockedPrograms.add(blockedHere("left over", nil))
	if got := NextBlockedProgramChange(); !strings.Contains(got, `"left over"`) {
		t.Fatalf("NextBlockedProgramChange = %q, want the change left over", got)
	}
}

func TestDependenciesPassTheBlockedProgramChangesOn(t *testing.T) {
	heard := make(chan blockedProgram, 2)
	dependencies, err := newDependencies(dependencyOptions{
		ctx: t.Context(), goos: "android", home: t.TempDir(), cache: t.TempDir(),
		programBlocked: func(change terminal.BlockedProgramChange) { heard <- blockedProgram{change: change} },
		remoteProgramBlocked: func(runTarget remoteengine.RunTarget, change terminal.BlockedProgramChange) {
			heard <- blockedProgram{runTarget: runTarget, change: change}
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	dependencies.ProgramBlocked(blockedChange("one", nil))
	dependencies.RemoteProgramBlocked(onMirage, blockedChange("two", nil))
	if here, remote := <-heard, <-heard; here.change.SessionID != "one" || remote.runTarget != onMirage || remote.change.SessionID != "two" {
		t.Fatalf("heard %+v and %+v, want one here and two on mirage", here, remote)
	}
}
