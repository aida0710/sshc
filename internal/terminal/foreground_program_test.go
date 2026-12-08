//go:build linux || darwin

package terminal_test

import (
	"context"
	"testing"

	"sshc/internal/terminal"
	"sshc/internal/testwait"
)

func TestTitleNamesTheCommandAnInteractiveShellRunsAndItsFolder(t *testing.T) {
	shell := lookProgram(t, "sh")
	registry := &terminal.Registry{
		Start:  terminal.NewStarter(),
		Limits: func() terminal.Limits { return terminal.Limits{MaxSessions: 2, Scrollback: 16 << 10} },
	}
	t.Cleanup(func() {
		registry.ForceClose()
		_ = registry.Wait()
	})
	// 対話のシェルはジョブを制御する。コマンドごとに別のプロセスグループに入れ、それにターミナルを渡す。
	// エンジンが読むのはこれである。
	session, err := registry.Open(context.Background(), terminal.Spec{
		Kind: terminal.KindShell, Title: "sh",
		Size:    terminal.Size{Cols: 80, Rows: 24},
		Command: terminal.Command{Path: shell, Dir: "/", Arguments: []string{"-i"}},
	})
	if err != nil {
		t.Fatalf("Open() = %v", err)
	}
	waitForTitle := func(want string) {
		t.Helper()
		got := ""
		if !testwait.ReachedWithin(realShellLimit, func() bool {
			got = session.View().Presentation.DisplayTitle
			return got == want
		}) {
			t.Fatalf("title = %q, want %q", got, want)
		}
	}

	waitForTitle("sh /")
	if _, err := session.Write([]byte("sleep 30\n")); err != nil {
		t.Fatal(err)
	}
	waitForTitle("sleep /")
	if _, err := session.Write([]byte{0x03}); err != nil {
		t.Fatal(err)
	}
	waitForTitle("sh /")
}
