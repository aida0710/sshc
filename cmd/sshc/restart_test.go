package main

import (
	"context"
	"errors"
	"io"
	"net/http"
	"strings"
	"testing"

	"sshc/internal/httpserver"
)

// restartTestEngine は、engine.lock を持ち、頼まれたら止まる engine を stateDir に置く。
// 止まるよう頼まれた回数を返す関数を返す。
func restartTestEngine(t *testing.T, stateDir string) (client *http.Client, stops func() int) {
	t.Helper()
	release := holdTestEngineLock(t, stateDir)
	writeTestHandoff(t, stateDir, backgroundTestURL)
	stopped := 0
	client = backgroundTestClient(func(response http.ResponseWriter, request *http.Request) {
		switch request.URL.Path {
		case httpserver.StatusPath:
			io.WriteString(response, validEngineStatus())
		case httpserver.StopPath:
			response.WriteHeader(http.StatusAccepted)
			stopped++
			_ = release()
		}
	})
	return client, func() int { return stopped }
}

type restartTestRun struct {
	manager     *fakeServiceManager
	environment commandEnvironment
	// startBackground は、バックグラウンドで engine を起動する処理の代わりである。nil なら、呼ばれたら失敗にする。
	startBackground backgroundEngineStarter
}

func runTestRestart(t *testing.T, test restartTestRun) (code int, stdout, stderr string) {
	t.Helper()
	var out, problems strings.Builder
	test.environment.home, test.environment.stdout, test.environment.stderr = t.TempDir(), &out, &problems
	if test.startBackground == nil {
		test.startBackground = func() (*detachedProcess, error) {
			t.Error("an engine was started in the background")
			return nil, errors.New("must not start")
		}
	}
	code = runRestart(context.Background(), restartRun{
		yes: true, environment: test.environment,
		dependencies: restartDependencies{
			manager:         func(string) (engineServiceManager, error) { return test.manager, nil },
			executable:      func(context.Context) (string, error) { return "/opt/sshc/bin/sshc", nil },
			startBackground: test.startBackground,
			engineStatus:    (&fixedEngineStatus{answer: passwordlessVault}).read,
		},
	})
	return code, out.String(), problems.String()
}

func TestRestartRestartsTheManagedServiceThatRunsTheEngine(t *testing.T) {
	manager := &fakeServiceManager{state: serviceActive}
	code, stdout, stderr := runTestRestart(t, restartTestRun{manager: manager, environment: commandEnvironment{stateDir: t.TempDir()}})
	if code != 0 || manager.restartExecutable != "/opt/sshc/bin/sshc" || manager.installed != "" || !strings.Contains(stdout, "restarted the sshc engine") {
		t.Fatalf("code=%d restart=%q installed=%q stdout=%q stderr=%q", code, manager.restartExecutable, manager.installed, stdout, stderr)
	}
}

func TestRestartStopsAnEngineOutsideTheInstalledServiceBeforeStartingTheService(t *testing.T) {
	stateDir := t.TempDir()
	client, stops := restartTestEngine(t, stateDir)
	manager := &fakeServiceManager{state: serviceInactive}
	manager.onInstall = func() {
		if running, err := isEngineRunning(stateDir); err != nil || running {
			t.Errorf("the service was started while the engine outside it still ran: %v, %v", running, err)
		}
	}
	code, stdout, stderr := runTestRestart(t, restartTestRun{manager: manager, environment: commandEnvironment{stateDir: stateDir, client: client}})
	if code != 0 || stops() != 1 || manager.installed != "/opt/sshc/bin/sshc" || !strings.Contains(stdout, "restarted the sshc engine") {
		t.Fatalf("code=%d stops=%d installed=%q stdout=%q stderr=%q", code, stops(), manager.installed, stdout, stderr)
	}
}

func TestRestartWithoutAServiceStopsTheEngineAndStartsItInTheBackground(t *testing.T) {
	stateDir := t.TempDir()
	client, stops := restartTestEngine(t, stateDir)
	started := false
	code, stdout, stderr := runTestRestart(t, restartTestRun{
		manager: &fakeServiceManager{state: serviceAbsent}, environment: commandEnvironment{stateDir: stateDir, client: client},
		startBackground: func() (*detachedProcess, error) {
			if stops() != 1 {
				t.Errorf("the engine was started before the running engine stopped")
			}
			started = true
			holdTestEngineLock(t, stateDir)
			return &detachedProcess{pid: testHandoff(backgroundTestURL).PID, release: func() {}}, nil
		},
	})
	if code != 0 || !started || !strings.Contains(stdout, "restarted the sshc engine") {
		t.Fatalf("code=%d started=%v stdout=%q stderr=%q", code, started, stdout, stderr)
	}
}

func TestRestartLeavesAServiceDefinitionItDoesNotManage(t *testing.T) {
	manager := &fakeServiceManager{state: serviceUnmanaged}
	code, _, stderr := runTestRestart(t, restartTestRun{manager: manager, environment: commandEnvironment{stateDir: t.TempDir()}})
	if code != exitFailure || manager.installed != "" || manager.restartExecutable != "" || !strings.Contains(stderr, "not managed by sshc") {
		t.Fatalf("code=%d installed=%q restart=%q stderr=%q", code, manager.installed, manager.restartExecutable, stderr)
	}
}

func TestRestartDoesNotStartTheServiceWhenTheEngineOutsideItDoesNotStop(t *testing.T) {
	stateDir := t.TempDir()
	holdTestEngineLock(t, stateDir)
	writeTestHandoff(t, stateDir, backgroundTestURL)
	client := backgroundTestClient(func(response http.ResponseWriter, request *http.Request) {
		if request.URL.Path == httpserver.StopPath {
			response.WriteHeader(http.StatusForbidden)
			return
		}
		io.WriteString(response, validEngineStatus())
	})
	manager := &fakeServiceManager{state: serviceInactive}
	code, _, stderr := runTestRestart(t, restartTestRun{manager: manager, environment: commandEnvironment{stateDir: stateDir, client: client}})
	if code != exitFailure || manager.installed != "" || !strings.Contains(stderr, "refused to stop") {
		t.Fatalf("code=%d installed=%q stderr=%q", code, manager.installed, stderr)
	}
}

func TestRestartDoesNotStopTheEngineItselfWhenItRewritesTheDefinitionOfARunningService(t *testing.T) {
	stateDir := t.TempDir()
	client, stops := restartTestEngine(t, stateDir)
	manager := &fakeServiceManager{state: serviceActive, restartPlanErr: errOutdatedServiceDefinition, registers: true}
	code, _, stderr := runTestRestart(t, restartTestRun{manager: manager, environment: commandEnvironment{stateDir: stateDir, client: client}})
	// 先に止めた engine は、起動し直す途中だと分からず、ローカルのシェルを終わらせる。
	if code != 0 || stops() != 0 || manager.installed != "/opt/sshc/bin/sshc" {
		t.Fatalf("code=%d stops=%d installed=%q stderr=%q", code, stops(), manager.installed, stderr)
	}
}

func TestRestartRewritesADefinitionFromAnOlderVersionThatStartsThisInstallation(t *testing.T) {
	manager := &fakeServiceManager{state: serviceActive, restartPlanErr: errOutdatedServiceDefinition, registers: true}
	code, stdout, stderr := runTestRestart(t, restartTestRun{manager: manager, environment: commandEnvironment{stateDir: t.TempDir()}})
	// 以前の形の定義は再起動では直らないので、書き直して起動する。
	if code != 0 || manager.installed != "/opt/sshc/bin/sshc" || manager.restartExecutable != "" || !strings.Contains(stdout, "rewrite the service definition from an older sshc") {
		t.Fatalf("code=%d installed=%q restart=%q stdout=%q stderr=%q", code, manager.installed, manager.restartExecutable, stdout, stderr)
	}
}

func TestRestartLeavesAnOlderDefinitionThatStartsAnotherInstallation(t *testing.T) {
	manager := &fakeServiceManager{state: serviceActive, restartPlanErr: errOutdatedServiceDefinition}
	code, _, stderr := runTestRestart(t, restartTestRun{manager: manager, environment: commandEnvironment{stateDir: t.TempDir()}})
	if code != exitFailure || manager.installed != "" || !strings.Contains(stderr, outdatedServiceDefinitionAdvice) {
		t.Fatalf("code=%d installed=%q stderr=%q", code, manager.installed, stderr)
	}
}
