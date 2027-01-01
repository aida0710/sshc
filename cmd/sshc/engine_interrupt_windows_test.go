//go:build windows

package main

import (
	"context"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"

	"sshc/internal/terminal"
)

const (
	shellInterruptHelperEnvironment = "SSHC_TEST_SHELL_INTERRUPT"
	// controlC は、ターミナルで Ctrl+C を押すとシェルへ送る文字である。
	controlC = 0x03
	// shellProgramStartLimit は、シェルの中のプログラムが合図を待ち始めるまでの上限である。
	// CI の Windows ではプロセスの起動に数秒かかることがある。
	shellProgramStartLimit = 30 * time.Second
	// shellInterruptLimit は、Ctrl+C を送ってからプログラムが終わるまでの上限である。届けば
	// すぐ終わるので、過ぎたら届いていないとみなす。
	shellInterruptLimit = 20 * time.Second
)

// 裏で起動したエンジンと同じフラグで別のプロセスを起動し、その中のローカルシェルで試す。
// このテストのプロセスで直に試すと、Ctrl+C を無視する属性が付いていないので確かめにならない。
func TestCtrlCStopsAProgramInALocalShellOfABackgroundEngine(t *testing.T) {
	if os.Getenv(shellInterruptHelperEnvironment) != "" {
		interruptAProgramInALocalShell(t)
		return
	}
	executable, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	engine := exec.Command(executable, "-test.run=^TestCtrlCStopsAProgramInALocalShellOfABackgroundEngine$")
	engine.Env = append(os.Environ(), shellInterruptHelperEnvironment+"=1")
	configureDetachedProcess(engine)
	// CI のジョブは、ジョブの外へ出るプロセスを断ることがある。
	clearProcessBreakaway(engine)
	if output, err := engine.CombinedOutput(); err != nil {
		t.Fatalf("background engine helper: %v\n%s", err, output)
	}
}

func interruptAProgramInALocalShell(t *testing.T) {
	t.Helper()
	if err := releaseEngineConsole(); err != nil {
		t.Fatalf("releaseEngineConsole = %v", err)
	}
	if err := stopIgnoringInterrupts(); err != nil {
		t.Fatalf("stopIgnoringInterrupts = %v", err)
	}
	executable, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	program, err := terminal.NewStarter().Start(context.Background(), terminal.Command{
		Path: executable,
		// 合図を待ち、Ctrl+C なら exitInterrupted で終わる補助のプロセスである。
		Arguments: []string{"-test.run=^TestWindowsCtrlBreakEndsWithTheInterruptCode$"},
		Env:       append(os.Environ(), signalHelperEnvironment+"=1"),
	}, terminal.Size{Cols: 80, Rows: 24})
	if err != nil {
		t.Fatalf("Start = %v", err)
	}
	t.Cleanup(func() {
		// Ctrl+C が効かなければ、プログラムは動いたままである。
		_ = program.ForceClose()
		_ = program.Close()
	})

	waiting := make(chan error, 1)
	go func() {
		waiting <- readUntilReady(program)
		// 読むのをやめると、擬似コンソールの出力が詰まり、プログラムが終われないことがある。
		_, _ = io.Copy(io.Discard, program)
	}()
	select {
	case err := <-waiting:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(shellProgramStartLimit):
		t.Fatal("the program in the shell never started waiting for signals")
	}

	if _, err := program.Write([]byte{controlC}); err != nil {
		t.Fatalf("Write = %v", err)
	}
	exited := make(chan terminal.ExitInfo, 1)
	go func() { exited <- program.Wait() }()
	select {
	case info := <-exited:
		if info.Code != exitInterrupted {
			t.Fatalf("exit after Ctrl+C = %#v, want code %d", info, exitInterrupted)
		}
	case <-time.After(shellInterruptLimit):
		t.Fatal("Ctrl+C did not stop the program in the shell")
	}
}

// readUntilReady は、補助のプロセスが合図を待ち始めたと告げる（"ready"）まで、画面の出力を読む。
func readUntilReady(console io.Reader) error {
	var screen strings.Builder
	buffer := make([]byte, 4096)
	for !strings.Contains(screen.String(), "ready") {
		read, err := console.Read(buffer)
		screen.Write(buffer[:read])
		if err != nil {
			return fmt.Errorf("the console ended before the program was ready: %w\n%s", err, screen.String())
		}
	}
	return nil
}
