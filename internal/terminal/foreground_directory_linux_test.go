package terminal_test

import (
	"context"
	"path/filepath"
	"testing"

	"sshc/internal/terminal"
	"sshc/internal/testwait"
)

func TestForegroundDirectoryIsWhereTheRunningProgramWorks(t *testing.T) {
	shell := lookProgram(t, "sh")
	directory, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	registry := &terminal.Registry{
		Start:  terminal.NewStarter(),
		Limits: func() terminal.Limits { return terminal.Limits{MaxSessions: 2, Scrollback: 16 << 10} },
	}
	t.Cleanup(func() {
		registry.ForceClose()
		_ = registry.Wait()
	})
	// シェルは別の場所で始まり、`cd project && claude` のように移動する。
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindShell, Title: "sh",
		Size: terminal.Size{Cols: 80, Rows: 24},
		Command: terminal.Command{
			Path: shell, Dir: "/",
			Arguments: []string{"-c", "cd \"$1\" && read ignored", "sh", directory},
		},
	})
	if err != nil {
		t.Fatalf("Open() = %v", err)
	}

	got := ""
	if !testwait.ReachedWithin(realShellLimit, func() bool {
		got, err = session.ForegroundDirectory()
		return err == nil && got == directory
	}) {
		t.Fatalf("ForegroundDirectory() = %q, %v; want %q", got, err, directory)
	}
}
