package terminal_test

import (
	"context"
	"slices"
	"testing"

	"sshc/internal/terminal"
)

func TestOpeningAShellTellsItItsOwnSessionID(t *testing.T) {
	registry, starter := newRegistry(terminal.DefaultLimits())
	environment := []string{"HOME=/Users/someone", "TERM_PROGRAM=sshc"}

	var ids []string
	for range 2 {
		session, err := registry.Open(context.Background(), terminal.Spec{
			Kind: terminal.KindShell, Command: terminal.Command{Path: "/bin/zsh", Env: environment},
		})
		if err != nil {
			t.Fatal(err)
		}
		ids = append(ids, session.ID())
	}

	for index, id := range ids {
		want := []string{"HOME=/Users/someone", "TERM_PROGRAM=sshc", "SSHC_SESSION_ID=" + id}
		if got := starter.commands[index].Env; !slices.Equal(got, want) {
			t.Errorf("shell %d environment = %q; want %q", index, got, want)
		}
	}
	if want := []string{"HOME=/Users/someone", "TERM_PROGRAM=sshc"}; !slices.Equal(environment, want) {
		t.Errorf("the caller's environment became %q", environment)
	}
}

// Env が nil のコマンドは、このプロセスの環境を継ぐ。変数だけを入れると、継ぐはずの環境が無くなる。
func TestOpeningAShellThatInheritsTheEngineEnvironmentStillInheritsIt(t *testing.T) {
	registry, starter := newRegistry(terminal.DefaultLimits())
	if _, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindShell, Command: terminal.Command{Path: "/bin/zsh"},
	}); err != nil {
		t.Fatal(err)
	}
	if got := starter.commands[0].Env; got != nil {
		t.Errorf("environment = %q; want nil", got)
	}
}
