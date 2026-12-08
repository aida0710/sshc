//go:build linux || darwin

package terminal_test

import (
	"context"
	"runtime"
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

	// シェルの名前は、OS の sh の実体で決まる。作業フォルダは Linux だけが読める（macOS は、シェルが知らせたものだけ）。
	folder := ""
	if runtime.GOOS == "linux" {
		folder = " /"
	}
	// macOS の sh は起動の途中で名前が変わる（sh から bash）。名前とタイトルを同じ View から読み、そろうまで待つ。
	shellName := ""
	testwait.UntilWithin(t, realShellLimit, func() bool {
		presentation := session.View().Presentation
		shellName = presentation.Program
		return shellName != "" && presentation.DisplayTitle == shellName+folder
	})
	waitForTitle(shellName + folder)
	if _, err := session.Write([]byte("sleep 30\n")); err != nil {
		t.Fatal(err)
	}
	waitForTitle("sleep" + folder)
	if _, err := session.Write([]byte{0x03}); err != nil {
		t.Fatal(err)
	}
	waitForTitle(shellName + folder)
}
