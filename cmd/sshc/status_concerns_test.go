package main

import (
	"context"
	"strings"
	"testing"

	"sshc/internal/handoff"
)

func statusConcerns(t *testing.T, engineVersion string, manager *fakeServiceManager) string {
	t.Helper()
	var stderr strings.Builder
	environment := commandEnvironment{home: t.TempDir(), stderr: &stderr}
	if manager != nil {
		environment.serviceManager = func(string) (engineServiceManager, error) { return manager, nil }
	}
	reportEngineConcerns(context.Background(), environment, handoff.EngineStatus{Version: engineVersion})
	return stderr.String()
}

func TestStatusSaysWhenTheEngineIsNotTheVersionOfThisSSHC(t *testing.T) {
	// 更新で実行ファイルだけが替わり、古い engine が動き続けている。
	concerns := statusConcerns(t, "v0.0.1-older", nil)
	if !strings.Contains(concerns, "v0.0.1-older") || !strings.Contains(concerns, version) || !strings.Contains(concerns, "sshc restart") {
		t.Fatalf("concerns = %q", concerns)
	}
	if concerns := statusConcerns(t, version, nil); concerns != "" {
		t.Fatalf("an engine of this version raised concerns: %q", concerns)
	}
}

func TestStatusSaysWhenTheEngineRunsOutsideTheInstalledService(t *testing.T) {
	if !serviceSupervisesEngine {
		t.Skip("this OS has no service manager that restarts the engine")
	}
	for state, want := range map[serviceState]bool{
		serviceInactive: true, serviceActive: false, serviceAbsent: false, serviceUnmanaged: false,
	} {
		concerns := statusConcerns(t, version, &fakeServiceManager{state: state})
		if strings.Contains(concerns, "outside the managed service") != want {
			t.Errorf("state %v: concerns = %q", state, concerns)
		}
	}
}
