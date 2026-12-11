package terminal_test

import (
	"testing"

	"sshc/internal/testwait"
)

func TestTheConversationOfClaudeCodeIsKnownWhileItRunsAndGoneOnceItReturnsToThePrompt(t *testing.T) {
	shell := &claudeCodeProcess{fakeProcess: newFakeProcess()}
	session, _ := openLosing(t, shell)
	if conversation := session.ProgramConversation(); conversation != "" {
		t.Fatalf("ProgramConversation() = %q before Claude Code started", conversation)
	}

	shell.feed(claudeCodeReport)
	testwait.Until(t, func() bool { return session.ProgramConversation() == conversationOfDunlin })

	shell.feed("\x1b]133;A\a$ ")
	testwait.Until(t, func() bool { return session.ProgramConversation() == "" })
}
