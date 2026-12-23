package terminal

import (
	"testing"
	"time"
)

// プロンプトの印（OSC 133;A）を送らないシェルで、プログラムが状態を報告したまま終わったときの試験である。

const claudeCodeWorkingReport = "state=working:app=claude-code"

func (shell *shellForTitle) reports(t *testing.T, fields string) {
	t.Helper()
	report, ok := parseProgramStatus(fields)
	if !ok {
		t.Fatalf("report %q was not read", fields)
	}
	shell.session.acceptProgramStatus(1, report, time.Now())
}

func (shell *shellForTitle) statusState() ProgramStatusState {
	if status := shell.session.View().ProgramStatus; status != nil {
		return status.State
	}
	return ""
}

func TestWorkOfAKilledProgramEndsOnceTheShellIsInFrontAgain(t *testing.T) {
	for _, state := range []ProgramStatusState{ProgramStatusWorking, ProgramStatusBlocked} {
		shell := newShellForTitle()
		shell.process.runs(5000, "claude")
		shell.reports(t, "state="+string(state)+":app=claude-code")
		if got := shell.statusState(); got != state {
			t.Fatalf("status while Claude Code runs = %q, want %q", got, state)
		}
		shell.process.returnsToPrompt()
		if got := shell.statusState(); got != "" {
			t.Errorf("status after Claude Code was killed while %s = %q, want none", state, got)
		}
	}
}

func TestResultOfAProgramStaysOnceTheShellIsInFrontAgain(t *testing.T) {
	shell := newShellForTitle()
	shell.process.runs(5000, "make")
	shell.reports(t, "state=done:app=make")
	shell.process.returnsToPrompt()
	if got := shell.statusState(); got != ProgramStatusDone {
		t.Fatalf("status at the prompt = %q, want the result to stay", got)
	}
}

func TestWorkTheShellItselfReportsStaysAtThePrompt(t *testing.T) {
	shell := newShellForTitle()
	shell.reports(t, "state=working:app=deploy")
	if got := shell.statusState(); got != ProgramStatusWorking {
		t.Fatalf("status reported from the prompt = %q, want it kept", got)
	}
}

func TestWorkEndsAlsoWithTheRunningCommandKeptOutOfTheTitle(t *testing.T) {
	shell := newShellForTitle()
	shell.session.runningCommandTitle = func() bool { return false }
	shell.process.runs(5000, "claude")
	shell.reports(t, claudeCodeWorkingReport)
	shell.process.returnsToPrompt()
	if got := shell.statusState(); got != "" {
		t.Fatalf("status after Claude Code was killed = %q, want none", got)
	}
	if got := shell.presentation(); got.Program != "" {
		t.Fatalf("presentation with the setting off = %+v, want no program", got)
	}
}

func TestStateGeminiCLIShowedInItsTitleEndsOnceTheShellIsInFrontAgain(t *testing.T) {
	shell := newShellForTitle()
	shell.process.runs(5000, "gemini")
	shell.session.acceptTitle(1, "✦  Working… (sshc)")
	if got := shell.statusState(); got != ProgramStatusWorking {
		t.Fatalf("status while Gemini CLI works = %q", got)
	}
	shell.process.returnsToPrompt()
	if got := shell.statusState(); got != "" {
		t.Fatalf("status after Gemini CLI was killed = %q, want none", got)
	}
}

// SSH の接続先の前面は裏で読み直すので、手元にあるのは報告より前の状態のことがある。
func TestWorkIsNotEndedByAForegroundReadBeforeTheReport(t *testing.T) {
	shell := newShellForTitle()
	shell.process.observedAt = time.Now().Add(-time.Second)
	shell.reports(t, claudeCodeWorkingReport)
	if got := shell.statusState(); got != ProgramStatusWorking {
		t.Fatalf("status with only an older reading = %q, want it kept", got)
	}

	shell.process.runs(5000, "claude")
	shell.process.observedAt = time.Now()
	if got := shell.statusState(); got != ProgramStatusWorking {
		t.Fatalf("status while Claude Code runs = %q", got)
	}
	// 終わる直前の報告のあとに読めるのは、もうシェルに戻った状態だけである。
	shell.reports(t, claudeCodeWorkingReport)
	shell.process.returnsToPrompt()
	shell.process.observedAt = time.Now()
	if got := shell.statusState(); got != "" {
		t.Fatalf("status after Claude Code was killed = %q, want none", got)
	}
}
