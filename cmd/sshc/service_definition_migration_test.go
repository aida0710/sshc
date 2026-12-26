//go:build linux

package main

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// unitWrittenByV085 は、v0.85.0 までの sshc service install が書いた unit である。
func unitWrittenByV085(executable string) string {
	return serviceUnitMarker +
		"[Unit]\nDescription=sshc engine\nAfter=default.target\n\n" +
		"[Service]\nType=simple\nExecStart=\"" + executable + "\" engine\nRestart=on-failure\nSuccessExitStatus=130\n\n" +
		"[Install]\nWantedBy=default.target\n"
}

// unitWrittenByV095 は、v0.95.1 までの sshc service install が書いた unit である。
func unitWrittenByV095(executable string) string {
	return serviceUnitMarker +
		"[Unit]\nDescription=sshc engine\nAfter=default.target\n\n" +
		"[Service]\nType=simple\nExecStart=\"" + executable + "\" engine\nRestart=on-failure\nSuccessExitStatus=130\n" +
		"KillMode=mixed\nTimeoutStopSec=44\n\n" +
		"[Install]\nWantedBy=default.target\n"
}

func writeTestUnit(t *testing.T, manager *linuxServiceManager, contents string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(manager.unitPath()), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(manager.unitPath(), []byte(contents), 0o600); err != nil {
		t.Fatal(err)
	}
}

func TestTheUnitLeavesTheShellsToTheNextEngineAndWaitsForTheEngineToStop(t *testing.T) {
	unit, err := systemdUnit("/opt/sshc/bin/sshc")
	if err != nil {
		t.Fatal(err)
	}
	// engine 自身の停止の上限（VPN のルートの停止を含む）より短く打ち切らない。
	for _, want := range []string{
		"KillMode=process\n", "FileDescriptorStoreMax=512\n", "NotifyAccess=main\n", "Environment=SSHC_KEEP_SHELLS=1\n", "TimeoutStopSec=44\n",
	} {
		if !strings.Contains(unit, want) {
			t.Errorf("unit lacks %q:\n%s", want, unit)
		}
	}
}

func TestTheUnitKeepsTheOtherSessionsWhenOneRunsOutOfMemory(t *testing.T) {
	unit, err := systemdUnit("/opt/sshc/bin/sshc")
	if err != nil {
		t.Fatal(err)
	}
	// 既定の stop では、ターミナルの中のプログラムが1つメモリ不足で止められただけで、unit ごと止まる。
	if !strings.Contains(unit, "OOMPolicy=continue\n") {
		t.Errorf("unit stops every session when one runs out of memory:\n%s", unit)
	}
}

func TestAUnitFromAnOlderVersionIsRecognizedByTheExecutableItStarts(t *testing.T) {
	manager := testLinuxServiceManager(t, &fakeServiceCommandRunner{})
	for _, older := range []string{unitWrittenByV085("/opt/sshc/bin/sshc"), unitWrittenByV095("/opt/sshc/bin/sshc")} {
		writeTestUnit(t, manager, older)
		if matches, err := manager.definitionFile().matches("/opt/sshc/bin/sshc"); err != nil || matches {
			t.Fatalf("an older unit matched the current definition: %v, %v\n%s", matches, err, older)
		}
		for executable, want := range map[string]bool{"/opt/sshc/bin/sshc": true, "/home/someone/build/sshc": false} {
			if registered, err := manager.RegistersExecutable(executable); err != nil || registered != want {
				t.Errorf("registers %s = %v, %v; want %v", executable, registered, err, want)
			}
		}
	}

	// 手書きの unit は、同じ実行ファイルを起動していても、sshc の定義として扱わない。
	writeTestUnit(t, manager, strings.TrimPrefix(unitWrittenByV085("/opt/sshc/bin/sshc"), serviceUnitMarker))
	if registered, err := manager.RegistersExecutable("/opt/sshc/bin/sshc"); err != nil || registered {
		t.Fatalf("a hand-written unit was treated as sshc's: %v, %v", registered, err)
	}
}

func TestRewritingAnOlderUnitReloadsSystemdWithoutStartingTheService(t *testing.T) {
	runner := &fakeServiceCommandRunner{}
	manager := testLinuxServiceManager(t, runner)
	writeTestUnit(t, manager, unitWrittenByV085("/opt/sshc/bin/sshc"))
	if err := manager.rewriteDefinition(context.Background(), "/opt/sshc/bin/sshc"); err != nil {
		t.Fatal(err)
	}
	if matches, err := manager.definitionFile().matches("/opt/sshc/bin/sshc"); err != nil || !matches {
		t.Fatalf("the unit was not rewritten to the current definition: %v, %v", matches, err)
	}
	if len(runner.calls) != 1 || strings.Join(runner.calls[0], " ") != "--user daemon-reload" {
		t.Fatalf("systemctl calls = %v", runner.calls)
	}
}

// fakeUpdatedService は、更新のあとの再起動が service に何を頼んだかを覚える。
type fakeUpdatedService struct {
	state     serviceState
	installed string
	rewritten string
	restarted string
}

func (service *fakeUpdatedService) Status(context.Context) (serviceState, error) {
	return service.state, nil
}
func (service *fakeUpdatedService) Install(_ context.Context, executable string) error {
	service.installed = executable
	return nil
}
func (service *fakeUpdatedService) RestartIfActive(_ context.Context, executable string) (bool, error) {
	service.restarted = executable
	return service.state == serviceActive, nil
}
func (service *fakeUpdatedService) rewriteDefinition(_ context.Context, executable string) error {
	service.rewritten = executable
	return nil
}

func TestAnUpdateRewritesAnOlderDefinitionAndStartsOnlyAServiceThatWasRunning(t *testing.T) {
	older := serviceRestartAfterUpdate{executable: "/opt/sshc/bin/sshc"}

	running := &fakeUpdatedService{state: serviceActive}
	if restarted, err := restartActiveService(context.Background(), running, older); err != nil || !restarted || running.installed != older.executable {
		t.Fatalf("running service: restarted = %v, err = %v, service = %+v", restarted, err, running)
	}

	// ユーザーが止めた service は、定義を書き直すだけで起動しない。
	stopped := &fakeUpdatedService{state: serviceInactive}
	if restarted, err := restartActiveService(context.Background(), stopped, older); err != nil || restarted || stopped.rewritten != older.executable || stopped.installed != "" {
		t.Fatalf("stopped service: restarted = %v, err = %v, service = %+v", restarted, err, stopped)
	}

	current := &fakeUpdatedService{state: serviceActive}
	restart := serviceRestartAfterUpdate{executable: "/opt/sshc/bin/sshc", isCurrentDefinition: true}
	if restarted, err := restartActiveService(context.Background(), current, restart); err != nil || !restarted || current.restarted != restart.executable || current.installed != "" {
		t.Fatalf("current definition: restarted = %v, err = %v, service = %+v", restarted, err, current)
	}
}

// plistWrittenByV095 は、v0.95 が書いた plist である。engine の出力の行き先が無かった。
func plistWrittenByV095(t *testing.T, executable, home string) string {
	t.Helper()
	current, err := launchdPlist(executable, home)
	if err != nil {
		t.Fatal(err)
	}
	return withOlderPart(t, current, plistPart{current: "    <string>--background</string>\n"})
}

// plistWrittenByV085 は、v0.85 が書いた plist である。KeepAlive が無条件だった。
func plistWrittenByV085(t *testing.T, executable, home string) string {
	t.Helper()
	return withOlderPart(t, plistWrittenByV095(t, executable, home), plistPart{
		current: "  <key>KeepAlive</key>\n  <dict>\n    <key>SuccessfulExit</key>\n    <false/>\n  </dict>\n",
		older:   "  <key>KeepAlive</key>\n  <true/>\n",
	})
}

// plistPart は、今の plist の一部と、以前のバージョンがそこに書いていたものである。無かったのなら older は空。
type plistPart struct{ current, older string }

func withOlderPart(t *testing.T, plist string, part plistPart) string {
	t.Helper()
	if strings.Count(plist, part.current) != 1 {
		t.Fatalf("the plist does not hold %q once:\n%s", part.current, plist)
	}
	return strings.Replace(plist, part.current, part.older, 1)
}

func TestAPlistFromAnOlderVersionIsRecognizedByTheExecutableItStarts(t *testing.T) {
	const registered = "/opt/sshc/bin/sshc"
	for version, written := range map[string]func(*testing.T, string, string) string{
		"v0.85": plistWrittenByV085, "v0.95": plistWrittenByV095,
	} {
		t.Run(version, func(t *testing.T) {
			manager := testLaunchdServiceManager(t, &fakeLaunchdCommandRunner{})
			if err := os.MkdirAll(filepath.Dir(manager.plistPath()), 0o700); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(manager.plistPath(), []byte(written(t, registered, manager.home)), 0o600); err != nil {
				t.Fatal(err)
			}
			if outdated, err := manager.IsDefinitionOutdated(); err != nil || !outdated {
				t.Errorf("outdated = %v, %v; want the update to rewrite it", outdated, err)
			}
			for executable, want := range map[string]bool{registered: true, "/home/someone/build/sshc": false} {
				if starts, err := manager.RegistersExecutable(executable); err != nil || starts != want {
					t.Errorf("registers %s = %v, %v; want %v", executable, starts, err, want)
				}
			}
		})
	}
}

// exitedWith は、終了コード code で終わったコマンドの失敗である。
type exitedWith struct{ code int }

func (exit exitedWith) Error() string { return "exit status" }
func (exit exitedWith) ExitCode() int { return exit.code }

// restartingExecutable は、サービスの再起動を任されたバイナリの代わりである。
type restartingExecutable struct {
	fakeInstallationCommands
	result  error
	problem string
	ran     installationProcess
}

func (executable *restartingExecutable) Run(_ context.Context, process installationProcess) error {
	executable.ran = process
	_, _ = process.stderr.Write([]byte(executable.problem))
	return executable.result
}

func TestAnUpdateLeavesTheServiceRestartToTheExecutableItInstalled(t *testing.T) {
	for _, test := range []struct {
		name      string
		result    error
		problem   string
		restarted bool
		failure   string
	}{
		{name: "restarted", restarted: true},
		{name: "no service to restart", result: exitedWith{code: updateServiceNotRestartedExit}},
		{name: "restart failed", result: exitedWith{code: exitFailure}, problem: "started service did not become ready\n", failure: "started service did not become ready"},
		{name: "could not run", result: errors.New("permission denied"), failure: "permission denied"},
	} {
		t.Run(test.name, func(t *testing.T) {
			installed := &restartingExecutable{result: test.result, problem: test.problem}
			restarted, err := restartServiceWithInstalledExecutable(installed)(context.Background(), "/opt/sshc/bin/sshc")
			if restarted != test.restarted || (err == nil) != (test.failure == "") || (err != nil && err.Error() != test.failure) {
				t.Fatalf("restarted = %v, err = %v", restarted, err)
			}
			if installed.ran.name != "/opt/sshc/bin/sshc" || strings.Join(installed.ran.args, " ") != "update --yes" {
				t.Fatalf("ran %s %v", installed.ran.name, installed.ran.args)
			}
			if !containsEnvironment(installed.ran.environment, updateServiceRestartEnvironment+"=/opt/sshc/bin/sshc") {
				t.Fatalf("the installed executable was not told to restart the service: %v", installed.ran.environment)
			}
		})
	}
}

func containsEnvironment(environment []string, entry string) bool {
	for _, candidate := range environment {
		if candidate == entry {
			return true
		}
	}
	return false
}
