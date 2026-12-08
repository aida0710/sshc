package terminal_test

import (
	"context"
	"encoding/base64"
	"testing"

	"sshc/internal/terminal"
	"sshc/internal/testwait"
)

func programStatusOf(session *terminal.Session) terminal.ProgramStatusState {
	if status := session.View().ProgramStatus; status != nil {
		return status.State
	}
	return ""
}

func TestTheEngineAnswersAProgramStatusQueryWithNothingFromAReport(t *testing.T) {
	registry, starter := newRegistry(terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	openShell(t, registry)
	process := starter.last()

	process.feed("\x1b]7501;state=working:id=secret\x1b\\\x1b]7501;?\a")
	testwait.Until(t, func() bool { return process.keystrokes() == "\x1b]7501;?\x1b\\" })
}

func TestAShellPromptEndsWhatTheProgramWasDoingButKeepsItsResult(t *testing.T) {
	registry, starter := newRegistry(terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	session := openShell(t, registry)
	process := starter.last()

	process.feed("\x1b]7501;state=done:id=lint\x1b\\\x1b]7501;state=blocked:kind=permission:app=claude\x1b\\")
	testwait.Until(t, func() bool { return programStatusOf(session) == terminal.ProgramStatusBlocked })
	if app := session.View().ProgramStatus.App; app != "claude" {
		t.Fatalf("app = %q, want claude", app)
	}
	process.feed("\x1b]133;A\a$ ")
	testwait.Until(t, func() bool { return programStatusOf(session) == terminal.ProgramStatusDone })

	// 全体のリセットは、すべての記録を消す。
	process.feed("\x1bc")
	testwait.Until(t, func() bool { return programStatusOf(session) == "" })
}

// Codex CLI は、0.163.0 から状態を OSC 7501 で送る。シーケンスは、Codex CLI のソース（rust-v0.174.0 の
// codex-rs/tui/src/terminal_program_status.rs）が書くとおりである。
func TestWhatCodexCLIReportsShowsInTheSessionList(t *testing.T) {
	registry, starter := newRegistry(terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	session := openShell(t, registry)
	process := starter.last()

	steps := []struct {
		name, sequence string
		state          terminal.ProgramStatusState
		kind           terminal.ProgramStatusKind
	}{
		{"working", "\x1b]7501;state=working:app=codex\x1b\\", terminal.ProgramStatusWorking, ""},
		// 0.163.0 は、何を待っているかを言わない。
		{"waiting, as 0.163.0 says it", "\x1b]7501;state=blocked:app=codex\x1b\\", terminal.ProgramStatusBlocked, ""},
		// 0.164.0 から、何を待っているかと、完了と失敗を言う。
		{"waiting for a permission", "\x1b]7501;state=blocked:app=codex:kind=permission\x1b\\", terminal.ProgramStatusBlocked, terminal.ProgramStatusPermission},
		{"waiting for an answer", "\x1b]7501;state=blocked:app=codex:kind=question\x1b\\", terminal.ProgramStatusBlocked, terminal.ProgramStatusQuestion},
		{"waiting to sign in", "\x1b]7501;state=blocked:app=codex:kind=auth\x1b\\", terminal.ProgramStatusBlocked, terminal.ProgramStatusAuth},
		{"done", "\x1b]7501;state=done:app=codex\x1b\\", terminal.ProgramStatusDone, ""},
		{"failed", "\x1b]7501;state=error:app=codex\x1b\\", terminal.ProgramStatusError, ""},
		{"idle", "\x1b]7501;state=idle:app=codex\x1b\\", terminal.ProgramStatusIdle, ""},
		// 0.174.0 から、起動のときの確認（フォルダを信頼するか）を、別の記録で言う。
		{"a startup dialog", "\x1b]7501;state=blocked:app=codex:kind=permission:id=startup/trust\x1b\\", terminal.ProgramStatusBlocked, terminal.ProgramStatusPermission},
		{"the startup dialog closed", "\x1b]7501;state=clear:id=startup/trust\x1b\\", terminal.ProgramStatusIdle, ""},
		// 終わるときは、すべての記録を消す。
		{"exited", "\x1b]7501;state=clear\x1b\\", "", ""},
	}
	for _, step := range steps {
		process.feed(step.sequence)
		shown := testwait.Reached(func() bool {
			status := session.View().ProgramStatus
			if step.state == "" {
				return status == nil
			}
			return status != nil && status.State == step.state && status.Kind == step.kind && status.App == "codex"
		})
		if !shown {
			t.Fatalf("%s: status = %+v, want %s %s", step.name, session.View().ProgramStatus, step.state, step.kind)
		}
	}
}

func TestANewShellDropsWhatTheOldProcessWasDoingButKeepsItsResult(t *testing.T) {
	spy := &openSpy{}
	registry, _ := newFastRegistry()
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "gateway", Title: "gateway", Open: spy.open,
	})
	if err != nil {
		t.Fatal(err)
	}
	spy.at(0).feed("\x1b]7501;state=error:id=deploy\x1b\\\x1b]7501;state=working:id=build\x1b\\\x1b]7501;state=idle\x1b\\")
	testwait.Until(t, func() bool { return programStatusOf(session) == terminal.ProgramStatusError })

	spy.at(0).exit(transportLost)
	testwait.Until(t, func() bool { return spy.count() >= 2 && session.View().State == terminal.StateConnected })
	spy.at(1).feed("\x1b]7501;state=clear:id=deploy\x1b\\")
	// 新しいシェルが failed の結果を消したので、古い process のものは何も残らない。
	testwait.Until(t, func() bool { return programStatusOf(session) == "" })
}

func TestTheSessionListsEveryProgramStatusRecordWithTheNameOfItsProgram(t *testing.T) {
	registry, starter := newRegistry(terminal.Limits{MaxSessions: 4, Scrollback: 1 << 12})
	session := openShell(t, registry)
	process := starter.last()

	// 子の記録（id にスラッシュのあるもの）は名前を言わず、親の claude の名前を受け継ぐ。
	process.feed("\x1b]7501;state=working:app=claude:id=main\x1b\\" +
		"\x1b]7501;state=working:id=main/explore:progress=30:title=" + base64.StdEncoding.EncodeToString([]byte("Explore")) + "\x1b\\" +
		"\x1b]7501;state=done:id=main/build:msg=" + base64.StdEncoding.EncodeToString([]byte("Built in 4s")) + "\x1b\\")
	testwait.Until(t, func() bool { return len(session.ProgramStatusRecords()) == 3 })

	records := session.ProgramStatusRecords()
	ids := []string{records[0].ID, records[1].ID, records[2].ID}
	if want := []string{"main", "main/build", "main/explore"}; ids[0] != want[0] || ids[1] != want[1] || ids[2] != want[2] {
		t.Fatalf("ids = %v, want %v", ids, want)
	}
	for _, record := range records {
		if record.Status.App != "claude" {
			t.Errorf("%s: app = %q, want claude", record.ID, record.Status.App)
		}
	}
	if explore := records[2].Status; explore.Title != "Explore" || explore.Progress == nil || *explore.Progress != 30 {
		t.Fatalf("main/explore = %+v, want the title Explore at 30%%", explore)
	}
	if build := records[1].Status; build.State != terminal.ProgramStatusDone || build.Message != "Built in 4s" {
		t.Fatalf("main/build = %+v, want done with its message", build)
	}

	// 親を消すと、子も消える。
	process.feed("\x1b]7501;state=clear:id=main\x1b\\")
	testwait.Until(t, func() bool { return len(session.ProgramStatusRecords()) == 0 })
}
