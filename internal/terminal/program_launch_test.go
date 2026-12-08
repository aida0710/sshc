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
	if hint := session.View().Resume; hint != nil {
		t.Errorf("Resume = %+v", hint)
	}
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
