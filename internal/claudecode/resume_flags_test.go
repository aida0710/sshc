package claudecode_test

import (
	"slices"
	"testing"

	"sshc/internal/claudecode"
)

func TestModelAndEffortAreKeptAndEverythingElseIsLeftOut(t *testing.T) {
	arguments := []string{
		"--dangerously-skip-permissions", "--model", "opus[1m]", "--append-system-prompt", "the deploy key is hunter2",
		"--effort=high", "--mcp-config", "/home/r100/mcp.json", "--chrome", "fix the dunlin build",
	}
	want := []string{"--model", "opus[1m]", "--effort", "high", "--chrome"}
	if got := claudecode.ResumeFlags(arguments); !slices.Equal(got, want) {
		t.Errorf("ResumeFlags() = %q, want %q", got, want)
	}
}

func TestAPermissionModeThatRelaxesTheChecksIsNotStartedAgain(t *testing.T) {
	for _, arguments := range [][]string{
		{"--permission-mode", "bypassPermissions"},
		{"--permission-mode=bypassPermissions"},
		{"--permission-mode", "acceptEdits"},
		{"--permission-mode", "auto"},
		{"--allow-dangerously-skip-permissions"},
		// 後の値で動いていたので、前の plan も付け直さない。
		{"--permission-mode", "plan", "--permission-mode", "bypassPermissions"},
	} {
		if got := claudecode.ResumeFlags(arguments); len(got) != 0 {
			t.Errorf("ResumeFlags(%q) = %q, want nothing", arguments, got)
		}
	}
	for _, mode := range []string{"plan", "dontAsk", "manual"} {
		if got := claudecode.ResumeFlags([]string{"--permission-mode", mode}); !slices.Equal(got, []string{"--permission-mode", mode}) {
			t.Errorf("%s = %q", mode, got)
		}
	}
}

func TestAValueThatAShellCouldReadAsCodeIsLeftOut(t *testing.T) {
	for _, value := range []string{"opus; rm -rf ~", "$(curl pelican)", "opus'", "op us", "", "-x"} {
		if got := claudecode.ResumeFlags([]string{"--model", value}); len(got) != 0 {
			t.Errorf("ResumeFlags(--model %q) = %q, want nothing", value, got)
		}
	}
}

func TestTheLaterOfARepeatedFlagWinsAndTheKeptFlagsReadTheSameAgain(t *testing.T) {
	kept := claudecode.ResumeFlags([]string{"--model", "sonnet", "--ide", "--model", "opus", "--model"})
	want := []string{"--model", "opus", "--ide"}
	if !slices.Equal(kept, want) {
		t.Fatalf("ResumeFlags() = %q, want %q", kept, want)
	}
	if again := claudecode.ResumeFlags(kept); !slices.Equal(again, kept) {
		t.Errorf("ResumeFlags(kept) = %q, want %q", again, kept)
	}
}
