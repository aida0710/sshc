//go:build linux || darwin

package main

import (
	"context"
	"testing"
)

type fakeFailedServiceStarter struct{ started string }

func (starter *fakeFailedServiceStarter) StartIfFailed(_ context.Context, executable string) (bool, error) {
	starter.started = executable
	return true, nil
}

func TestAnUpdateStartsAFailedServiceOnlyWhenNoEngineRunsOutsideIt(t *testing.T) {
	stateDir := t.TempDir()
	start := serviceStartAfterUpdate{stateDir: stateDir, executable: "/opt/sshc/bin/sshc"}
	starter := &fakeFailedServiceStarter{}
	if started, err := startFailedServiceUnlessEngineRuns(context.Background(), starter, start); err != nil || !started || starter.started != start.executable {
		t.Fatalf("without an engine: started = %v, err = %v, executable = %q", started, err, starter.started)
	}

	// サービスの外の engine が engine.lock を持っている。サービスを起動しても、同じ理由で落ちる。
	holdTestEngineLock(t, stateDir)
	starter = &fakeFailedServiceStarter{}
	if started, err := startFailedServiceUnlessEngineRuns(context.Background(), starter, start); err != nil || started || starter.started != "" {
		t.Fatalf("with an engine outside the service: started = %v, err = %v, executable = %q", started, err, starter.started)
	}
}
