package terminal_test

import (
	"context"
	"slices"
	"strings"
	"testing"

	"sshc/internal/claudecode"
	"sshc/internal/terminal"
	"sshc/internal/testwait"
)

// conversationOfDunlin は、テストの Claude Code が続けている会話の番号である。
const conversationOfDunlin = "0f0e0d0c-1111-2222-3333-444455556666"

// claudeCodeProcess は、前面で Claude Code が走っているシェルである。Claude Code は、会話 conversationOfDunlin を
// `--model opus` を付けて続けている。
type claudeCodeProcess struct {
	*fakeProcess
}

func (p *claudeCodeProcess) ForegroundClaudeCode(context.Context) (claudecode.Foreground, error) {
	return claudecode.Foreground{Resumption: claudecode.Resumption{
		Conversation: conversationOfDunlin, Flags: []string{"--model", "opus"},
	}}, nil
}

// slowClaudeCodeProcess は、探されると、asked に知らせてから answer が閉じるまで答えない claudeCodeProcess である。
// SSH の接続先で探すのに時間がかかるのに当たる。
type slowClaudeCodeProcess struct {
	claudeCodeProcess
	asked, answer chan struct{}
}

func (p *slowClaudeCodeProcess) ForegroundClaudeCode(ctx context.Context) (claudecode.Foreground, error) {
	close(p.asked)
	<-p.answer
	return p.claudeCodeProcess.ForegroundClaudeCode(ctx)
}

// openReopened は、前のエンジンの記録から開き直したセッションを、新しいシェル shell で開く。
func openReopened(t *testing.T, spec terminal.Spec, shell *fakeProcess) *terminal.Session {
	t.Helper()
	registry, _ := newFastRegistry()
	spec.Kind, spec.Alias, spec.Title = terminal.KindSSH, "dunlin", "dunlin"
	spec.Open = func(context.Context, terminal.Size) (terminal.Process, error) { return shell, nil }
	session, err := registry.Open(context.Background(), spec)
	if err != nil {
		t.Fatal(err)
	}
	testwait.Until(t, func() bool { return session.View().State == terminal.StateConnected })
	return session
}

func TestTheRecordForTheNextEngineHasTheConversationAndKeptFlagsOfTheRunningClaudeCode(t *testing.T) {
	first := &claudeCodeProcess{fakeProcess: newFakeProcess()}
	session, _ := openLosing(t, first)
	first.feed(claudeCodeReport)

	testwait.Until(t, func() bool { return session.Reopening().ResumeLaunch.Conversation != "" })
	reopening := session.Reopening()
	if reopening.ResumeProgram != "claude-code" || reopening.ResumeLaunch.Conversation != conversationOfDunlin ||
		!slices.Equal(reopening.ResumeLaunch.Flags, []string{"--model", "opus"}) {
		t.Errorf("Reopening() = %+v", reopening)
	}
}

func TestClaudeCodeThatReturnedToThePromptLeavesNoConversationToStartAgain(t *testing.T) {
	first := &claudeCodeProcess{fakeProcess: newFakeProcess()}
	session, _ := openLosing(t, first)
	first.feed(claudeCodeReport)
	testwait.Until(t, func() bool { return session.Reopening().ResumeLaunch.Conversation != "" })

	first.feed("\x1b]133;A\a$ ")
	testwait.Until(t, func() bool { return session.Reopening().ResumeLaunch.Conversation == "" })
}

func TestALookupThatEndsAfterClaudeCodeQuitDoesNotBringItsConversationBack(t *testing.T) {
	first := &slowClaudeCodeProcess{claudeCodeProcess: claudeCodeProcess{fakeProcess: newFakeProcess()}, asked: make(chan struct{}), answer: make(chan struct{})}
	session, _ := openLosing(t, first)
	first.feed(claudeCodeReport)
	<-first.asked

	first.feed("\x1b]133;A\a$ ")
	testwait.Until(t, func() bool { return strings.Contains(string(snapshotOf(session)), "$ ") })
	close(first.answer)
	first.feed("\x1b]7;file://host/home/me\x1b\\")
	testwait.Until(t, func() bool { return session.View().WorkingDirectory == "/home/me" })
	if launch := session.Reopening().ResumeLaunch; launch.Conversation != "" {
		t.Errorf("ResumeLaunch = %+v, found before Claude Code quit", launch)
	}
}

func TestAShellThatReplacedClaudeCodeOffersToContinueTheSameConversation(t *testing.T) {
	first := &claudeCodeProcess{fakeProcess: newFakeProcess()}
	session, spy := openLosing(t, first)
	first.feed(shellMovesToSource)
	first.feed(claudeCodeReport)
	testwait.Until(t, func() bool { return session.Reopening().ResumeLaunch.Conversation != "" })

	first.exit(transportLost)
	testwait.Until(t, func() bool { return len(spy.seen()) == 2 && session.View().Resume != nil })
	want := "cd -- '/home/me/src' && claude --resume " + conversationOfDunlin + " --model opus"
	if got := session.View().Resume.Command; got != want {
		t.Errorf("Command = %q, want %q", got, want)
	}
}

func TestAReopenedSessionStartsClaudeCodeAgainInItsConversationWhenAsked(t *testing.T) {
	shell := newFakeProcess()
	session := openReopened(t, terminal.Spec{
		ResumeProgram: "claude-code", ResumeStartsInDirectory: true, RestartProgram: true,
		ResumeLaunch: terminal.ProgramLaunch{Conversation: conversationOfDunlin, Flags: []string{"--model", "opus[1m]"}},
	}, shell)

	want := "claude --resume " + conversationOfDunlin + " --model 'opus[1m]'\r"
	testwait.Until(t, func() bool { return shell.keystrokes() == want })
	// 打ち込んだコマンドはシェルが出すので、同じことを案内のカードと行で言わない。
	testwait.Until(t, func() bool { return session.View().Resume == nil })
	if strings.Contains(string(snapshotOf(session)), "再開するには") {
		t.Errorf("the terminal also says how to continue: %q", snapshotOf(session))
	}
}

func TestAReopenedSessionNotAskedToStartClaudeCodeOffersTheCommandInstead(t *testing.T) {
	shell := newFakeProcess()
	session := openReopened(t, terminal.Spec{
		ResumeProgram: "claude-code", ResumeStartsInDirectory: true,
		ResumeLaunch: terminal.ProgramLaunch{Conversation: conversationOfDunlin, Flags: []string{"--model", "opus"}},
	}, shell)

	testwait.Until(t, func() bool { return session.View().Resume != nil })
	if got, want := session.View().Resume.Command, "claude --resume "+conversationOfDunlin+" --model opus"; got != want {
		t.Errorf("Command = %q, want %q", got, want)
	}
	if typed := shell.keystrokes(); typed != "" {
		t.Errorf("typed %q without being asked", typed)
	}
}

func TestAReopenedSessionWithNoKnownConversationIsNotStartedByItself(t *testing.T) {
	shell := newFakeProcess()
	session := openReopened(t, terminal.Spec{ResumeProgram: "claude-code", ResumeStartsInDirectory: true, RestartProgram: true}, shell)

	testwait.Until(t, func() bool { return session.View().Resume != nil })
	if got := session.View().Resume.Command; got != "claude --continue" {
		t.Errorf("Command = %q", got)
	}
	if typed := shell.keystrokes(); typed != "" {
		t.Errorf("typed %q for a program the engine did not see running", typed)
	}
}

func TestARestartThatTheStartupStepsCouldNotReachLeavesTheCommandOffered(t *testing.T) {
	shell := newFakeProcess()
	session := openReopened(t, terminal.Spec{
		ResumeProgram: "claude-code", ResumeStartsInDirectory: true, RestartProgram: true,
		ResumeLaunch: terminal.ProgramLaunch{Conversation: conversationOfDunlin},
		// このシェルは出力を待てないので、プロンプトを待つ手順は送られない。
		Startup: func() terminal.Startup {
			return terminal.Startup{Steps: []terminal.StartupStep{{Wait: "$ ", Send: "source ~/.venv/bin/activate", Enter: true}}}
		},
	}, shell)

	testwait.Until(t, func() bool {
		return strings.Contains(string(snapshotOf(session)), "接続時の自動実行の手順を送信しませんでした")
	})
	if hint := session.View().Resume; hint == nil || hint.Command != "claude --resume "+conversationOfDunlin {
		t.Errorf("Resume = %+v, want the command still offered", hint)
	}
	if typed := shell.keystrokes(); typed != "" {
		t.Errorf("typed %q", typed)
	}
}

func TestARestartIsTypedIntoTheFirstShellOnly(t *testing.T) {
	first, second := newFakeProcess(), newFakeProcess()
	spy := &tmuxNameSpy{process: func(open int) terminal.Process {
		if open == 1 {
			return first
		}
		return second
	}}
	registry, _ := newFastRegistry()
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindSSH, Alias: "dunlin", Title: "dunlin", Open: spy.open,
		ResumeProgram: "claude-code", ResumeStartsInDirectory: true, RestartProgram: true,
		ResumeLaunch: terminal.ProgramLaunch{Conversation: conversationOfDunlin},
	})
	if err != nil {
		t.Fatal(err)
	}
	testwait.Until(t, func() bool { return first.keystrokes() != "" })

	first.exit(transportLost)
	testwait.Until(t, func() bool { return len(spy.seen()) == 2 && session.View().State == terminal.StateConnected })
	if typed := second.keystrokes(); typed != "" {
		t.Errorf("the next shell got %q", typed)
	}
}

func TestARecordedLaunchWithAFlagThatIsNotKeptIsNotUsed(t *testing.T) {
	shell := newFakeProcess()
	session := openReopened(t, terminal.Spec{
		ResumeProgram: "claude-code", ResumeStartsInDirectory: true, RestartProgram: true,
		ResumeLaunch: terminal.ProgramLaunch{Conversation: conversationOfDunlin, Flags: []string{"--dangerously-skip-permissions"}},
	}, shell)

	if hint := session.View().Resume; hint != nil {
		t.Errorf("Resume = %+v", hint)
	}
	if typed := shell.keystrokes(); typed != "" {
		t.Errorf("typed %q", typed)
	}
}
