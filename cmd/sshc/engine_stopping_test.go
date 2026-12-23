package main

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"

	"sshc/internal/handoff"
)

// stoppingEngineStateDir は、止まる処理を始めたまま engine.lock を持っている engine の状態ディレクトリを作る。
func stoppingEngineStateDir(t *testing.T, pid int) string {
	t.Helper()
	stateDir := t.TempDir()
	release, err := lockEngineStart(stateDir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = release() })
	if err := handoff.MarkStopping(stateDir, pid); err != nil {
		t.Fatal(err)
	}
	return stateDir
}

func TestAnEngineThatHasNotFinishedStoppingIsReportedWithItsPID(t *testing.T) {
	forEachUnreachableCommand(t, func(t *testing.T, run unreachableEngineCommand) {
		var stderr strings.Builder

		code := run(context.Background(), stoppingEngineStateDir(t, 4321), &http.Client{}, &stderr)

		if code != 1 || !strings.Contains(stderr.String(), "the sshc engine (pid 4321) has not finished stopping") {
			t.Fatalf("exit = %d, stderr = %q; want 1 and the engine that is still stopping", code, stderr.String())
		}
	})
}

// 止まる処理の途中で強制終了した engine の印は残るが、engine.lock は OS が外す。
func TestAnEngineKilledWhileStoppingIsReportedAsNotRunning(t *testing.T) {
	forEachUnreachableCommand(t, func(t *testing.T, run unreachableEngineCommand) {
		stateDir := t.TempDir()
		if err := handoff.MarkStopping(stateDir, 4321); err != nil {
			t.Fatal(err)
		}
		var stderr strings.Builder

		code := run(context.Background(), stateDir, &http.Client{}, &stderr)

		if code != 1 || !strings.Contains(stderr.String(), "sshc is not running") {
			t.Fatalf("exit = %d, stderr = %q; want 1 and the advice to run sshc", code, stderr.String())
		}
	})
}

func TestWaitingForAnEngineThatIsStoppingNamesIt(t *testing.T) {
	_, err := waitForReadyEngine(context.Background(), stoppingEngineStateDir(t, 4321), engineReadiness{
		timeout: engineReadyPollInterval, client: &http.Client{},
	})
	if err == nil || !strings.Contains(err.Error(), "the sshc engine (pid 4321) has not finished stopping") {
		t.Fatalf("waitForReadyEngine() = %v, want the engine that is still stopping", err)
	}
}

func TestReplacingAnEngineThatIsStoppingNamesIt(t *testing.T) {
	stateDir := stoppingEngineStateDir(t, 4321)
	_, err := replaceRunningEngine(context.Background(), stateDir, engineOptions{Replace: true}, strings.NewReader(""), io.Discard, io.Discard, lockEngineStart)
	if err == nil || !strings.Contains(err.Error(), "the sshc engine (pid 4321) has not finished stopping") {
		t.Fatalf("replaceRunningEngine() = %v, want the engine that is still stopping", err)
	}
}
