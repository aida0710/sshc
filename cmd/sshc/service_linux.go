//go:build linux

package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"sshc/internal/shellhandover"
	"sshc/internal/storage"
)

const (
	serviceUnitName   = "sshc.service"
	serviceUnitMarker = "# Managed by sshc service install; schema=1\n"
)

var defaultSystemctlCandidates = []string{"/usr/bin/systemctl", "/bin/systemctl"}

type linuxServiceManager struct {
	home      string
	runner    serviceCommandRunner
	files     storage.FileSystem
	waitReady func(context.Context, string, serviceCommandRunner) error
	lock      func() (func() error, error)
}

func newPlatformServiceManager(home string) (engineServiceManager, error) {
	if !filepath.IsAbs(home) {
		return nil, errors.New("home directory is not absolute")
	}
	manager := newServiceManagerWithoutTool(filepath.Clean(home))
	if err := manager.resolveTool(); err != nil {
		return nil, err
	}
	return manager, nil
}

// newServiceManagerWithoutTool は、systemctl をまだ探していない manager を返す。
// home は絶対パスで、Clean 済みであること。
func newServiceManagerWithoutTool(home string) *linuxServiceManager {
	return &linuxServiceManager{
		home:      home,
		files:     storage.OSFileSystem{},
		waitReady: waitForServiceReady,
		lock:      serviceOperationLock(home),
	}
}

// resolveTool は、systemctl を探して、この manager が実行するツールにする。
func (manager *linuxServiceManager) resolveTool() error {
	systemctl, err := resolveSystemctl(defaultSystemctlCandidates, exec.LookPath, os.Stat)
	if err != nil {
		return err
	}
	manager.runner = osServiceCommandRunner{path: systemctl}
	return nil
}

func resolveSystemctl(
	candidates []string,
	lookPath func(string) (string, error),
	stat func(string) (os.FileInfo, error),
) (string, error) {
	return resolveServiceTool("systemctl", candidates, lookPath, stat)
}

func (manager *linuxServiceManager) unitPath() string {
	return filepath.Join(manager.home, ".config", "systemd", "user", serviceUnitName)
}

func (manager *linuxServiceManager) definitionFile() serviceDefinitionFile {
	return serviceDefinitionFile{
		files:           manager.files,
		path:            manager.unitPath(),
		marker:          serviceUnitMarker,
		name:            serviceUnitName,
		render:          systemdUnit,
		executableEntry: systemdExecStart,
	}
}

func (manager *linuxServiceManager) InstallPlan(executable string) (string, error) {
	if _, err := systemdUnit(executable); err != nil {
		return "", err
	}
	return fmt.Sprintf("install, enable, and start the systemd user service at %s using %s", manager.unitPath(), filepath.Clean(executable)), nil
}

func (manager *linuxServiceManager) DisablePlan() string {
	return fmt.Sprintf("stop, disable, and remove the systemd user service at %s", manager.unitPath())
}

func (manager *linuxServiceManager) Install(ctx context.Context, executable string) error {
	return manager.definitionSteps().install(ctx, executable)
}

// definitionSteps は、systemd の user service の登録と外し方である。
func (manager *linuxServiceManager) definitionSteps() serviceDefinitionSteps {
	return serviceDefinitionSteps{
		definition:      manager.definitionFile(),
		lock:            manager.lock,
		temporaryPrefix: ".sshc-service-",
		start: func(ctx context.Context) error {
			if err := manager.run(ctx, "--user", "daemon-reload"); err != nil {
				return err
			}
			if err := manager.run(ctx, "--user", "enable", serviceUnitName); err != nil {
				return err
			}
			// 起動に失敗し続けている unit は、起動の回数の上限（既定は10秒に5回）の手前にいる。
			// 数え直さずに restart すると上限を超え、unit が failed で止まる。enable した unit は
			// 読み込まれているので、reset-failed は失敗しない。
			if err := manager.run(ctx, "--user", "reset-failed", serviceUnitName); err != nil {
				return err
			}
			// enable --nowは既に動いているunitのExecStartを更新しないため、再導入でも
			// 新しいbinaryへ確実に切り替わるよう明示的にrestartする。
			return manager.run(ctx, "--user", "restart", serviceUnitName)
		},
		waitReady: manager.waitUntilReady,
		stopForRemoval: func(ctx context.Context) error {
			return manager.run(ctx, "--user", "disable", "--now", serviceUnitName)
		},
		afterRemoval: func(ctx context.Context) error {
			if err := manager.run(ctx, "--user", "daemon-reload"); err != nil {
				return err
			}
			// 起動に失敗して止まっていた unit は、定義を消しても、systemd が failed のまま覚えている。
			// 登録を外したあとに、失敗した unit の一覧へ残さない。
			failed, err := manager.stoppedByFailure(ctx)
			if err != nil || !failed {
				return err
			}
			return manager.run(ctx, "--user", "reset-failed", serviceUnitName)
		},
		afterRewrite: func(ctx context.Context) error {
			return manager.run(ctx, "--user", "daemon-reload")
		},
	}
}

func (manager *linuxServiceManager) Status(ctx context.Context) (serviceState, error) {
	snapshot, err := manager.definitionFile().readSnapshot()
	if err != nil || snapshot.state == serviceAbsent || snapshot.state == serviceUnmanaged {
		return snapshot.state, err
	}
	result, err := manager.runner.Run(ctx, "--user", "is-active", "--quiet", serviceUnitName)
	if err != nil {
		return serviceInactive, err
	}
	switch result.ExitCode {
	case 0:
		return serviceActive, nil
	case 3, 4:
		return serviceInactive, nil
	default:
		return serviceInactive, systemctlExitError([]string{"--user", "is-active", "--quiet", serviceUnitName}, result)
	}
}

// isChangingState は、unit が停止か起動の途中かを返す。起動に失敗して次の起動を待っている unit
// （auto-restart）も activating である。
func (manager *linuxServiceManager) isChangingState(ctx context.Context) (bool, error) {
	arguments := []string{"--user", "show", "--property=ActiveState", "--value", serviceUnitName}
	result, err := manager.runner.Run(ctx, arguments...)
	if err != nil {
		return false, err
	}
	if result.ExitCode != 0 {
		return false, systemctlExitError(arguments, result)
	}
	switch strings.TrimSpace(string(result.Output)) {
	case "activating", "deactivating", "reloading":
		return true, nil
	}
	return false, nil
}

func (manager *linuxServiceManager) StartsAtLogin(ctx context.Context) (bool, error) {
	snapshot, err := manager.definitionFile().readSnapshot()
	if err != nil || snapshot.state != serviceInactive {
		return false, err
	}
	answer, err := manager.runner.Run(ctx, "--user", "is-enabled", serviceUnitName)
	if err != nil {
		return false, err
	}
	// A runtime-only enablement disappears at logout; a unit file alone is not enabled.
	return answer.ExitCode == 0 && strings.TrimSpace(string(answer.Output)) == "enabled", nil
}

func (manager *linuxServiceManager) RestartPlan(executable string) (string, error) {
	return manager.definitionFile().restartPlan(executable)
}

func (manager *linuxServiceManager) RestartIfActive(ctx context.Context, executable string) (bool, error) {
	return restartServiceIfActive(ctx, manager, executable)
}

func (manager *linuxServiceManager) IsDefinitionOutdated() (bool, error) {
	return manager.definitionFile().isOutdated()
}

func (manager *linuxServiceManager) restartRunning(ctx context.Context) error {
	return manager.run(ctx, "--user", "try-restart", serviceUnitName)
}

// StartIfFailed は、起動の失敗で止まった unit を起動し直す。Restart=on-failure の unit は、起動の
// たびに落ちると StartLimitBurst（既定は10秒に5回）を使い切って failed で止まる。
func (manager *linuxServiceManager) StartIfFailed(ctx context.Context, executable string) (bool, error) {
	return startServiceIfFailed(ctx, manager, executable)
}

// RegistersExecutable は、sshc が書いた unit が executable を起動するかを返す。unit が以前の
// バージョンの形でも true を返す。
func (manager *linuxServiceManager) RegistersExecutable(executable string) (bool, error) {
	return manager.definitionFile().registers(executable)
}

// rewriteDefinition は、unit を今の形に書き直して systemd に読み直させる。unit は止めも始めもしない。
func (manager *linuxServiceManager) rewriteDefinition(ctx context.Context, executable string) error {
	return manager.definitionSteps().rewrite(ctx, executable)
}

// StartStopped は、止まっている unit を起動する。定義が executable を指していなければ何もしない。
func (manager *linuxServiceManager) StartStopped(ctx context.Context, executable string) (bool, error) {
	return startStoppedService(ctx, manager, executable)
}

func (manager *linuxServiceManager) stoppedByFailure(ctx context.Context) (bool, error) {
	// is-failed は failed のときだけ 0 で終わる。sshc stop で止めた unit は inactive で、0 以外になる。
	result, err := manager.runner.Run(ctx, "--user", "is-failed", "--quiet", serviceUnitName)
	if err != nil {
		return false, err
	}
	return result.ExitCode == 0, nil
}

func (manager *linuxServiceManager) startAfterFailure(ctx context.Context) error {
	// 失敗の回数を消さないと、start も「短い間に起動しすぎた」で断られる。停止の途中の unit では、
	// start は停止が終わるまで待ってから起動する。
	if err := manager.run(ctx, "--user", "reset-failed", serviceUnitName); err != nil {
		return err
	}
	return manager.run(ctx, "--user", "start", serviceUnitName)
}

func (manager *linuxServiceManager) acquireOperationLock() (func() error, error) {
	return acquireServiceOperationLock(manager.lock)
}

func (manager *linuxServiceManager) waitUntilReady(ctx context.Context) error {
	if manager.waitReady == nil {
		return errServiceReadinessUnavailable
	}
	return manager.waitReady(ctx, manager.home, manager.runner)
}

func waitForServiceReady(ctx context.Context, home string, runner serviceCommandRunner) error {
	return waitForServiceReadyWithin(serviceReadyTimeout)(ctx, home, runner)
}

// waitForServiceReadyWithin は、unit の engine の準備を timeout まで待つ関数を返す。
func waitForServiceReadyWithin(timeout time.Duration) func(context.Context, string, serviceCommandRunner) error {
	return func(ctx context.Context, home string, runner serviceCommandRunner) error {
		return waitForEngineReady(ctx, home, unitReadiness(runner, timeout))
	}
}

// unitReadiness は、engine が unit の main PID のプロセスであることまで確かめる準備の条件である。
func unitReadiness(runner serviceCommandRunner, timeout time.Duration) engineReadiness {
	return engineReadiness{
		timeout: timeout,
		mainPID: func(ctx context.Context) int {
			result, err := runner.Run(ctx, "--user", "show", "--property=MainPID", "--value", serviceUnitName)
			if err != nil || result.ExitCode != 0 {
				return 0
			}
			pid, parseErr := strconv.Atoi(strings.TrimSpace(string(result.Output)))
			if parseErr != nil {
				return 0
			}
			return pid
		},
		failureDetail: func(ctx context.Context) string { return serviceFailureDetail(ctx, runner) },
	}
}

func serviceFailureDetail(ctx context.Context, runner serviceCommandRunner) string {
	result, err := runner.Run(ctx, "--user", "show",
		"--property=ActiveState", "--property=SubState", "--property=Result", "--property=ExecMainStatus",
		"--value", serviceUnitName)
	if err != nil || result.ExitCode != 0 {
		return ""
	}
	lines := strings.Fields(string(result.Output))
	if len(lines) == 0 {
		return ""
	}
	return "systemd reports " + strings.Join(lines, "/")
}

func (manager *linuxServiceManager) Disable(ctx context.Context) (bool, error) {
	return manager.definitionSteps().disable(ctx)
}

func (manager *linuxServiceManager) run(ctx context.Context, arguments ...string) error {
	result, err := manager.runner.Run(ctx, arguments...)
	if err != nil {
		return err
	}
	if result.ExitCode != 0 {
		return systemctlExitError(arguments, result)
	}
	return nil
}

func systemctlExitError(arguments []string, result serviceCommandResult) error {
	return serviceToolExitError("systemctl", arguments, result)
}

// systemdStopTimeout は、unit の停止で systemd が engine の終了を待つ上限である。engine が自分の
// 停止に使ってよい時間（VPN のルートの停止を含む）より短くすると、後始末の途中で SIGKILL される。
const systemdStopTimeout = engineReleaseTimeout

// systemdKeptFileLimit は、systemd に預けられる fd の数である。シェル1つに1つと、状態に1つを使う。同時に開ける
// セッション（多くて terminal.MaxMaxSessions の200）と、閉じたがまだ取り消せるセッションを合わせた数より大きくする。
// 超えた分のシェルは、起動し直すと終わる。
const systemdKeptFileLimit = 512

func systemdUnit(executable string) (string, error) {
	execStart, err := systemdExecStart(executable)
	if err != nil {
		return "", err
	}
	return serviceUnitMarker +
		"[Unit]\n" +
		"Description=sshc engine\n" +
		"After=default.target\n" +
		"\n" +
		"[Service]\n" +
		"Type=simple\n" +
		execStart +
		"Restart=on-failure\n" +
		"SuccessExitStatus=130\n" +
		// 起動し直すときに、ローカルのシェルを次の engine へ渡す（internal/shellhandover）。process は、engine だけを
		// 止め、シェルを残す。起動し直さずに止まるときは、engine が残ったプロセスを止める。
		"KillMode=process\n" +
		"FileDescriptorStoreMax=" + strconv.Itoa(systemdKeptFileLimit) + "\n" +
		// fd を預けてよいのを engine だけにする。ターミナルの中のプログラムからの知らせは受け取らない。
		"NotifyAccess=main\n" +
		"Environment=" + shellhandover.KeepShellsVariable + "=1\n" +
		"TimeoutStopSec=" + strconv.Itoa(int(systemdStopTimeout/time.Second)) + "\n" +
		// ターミナルの中のプログラムは、この unit の cgroup で動く。カーネルがその1つをメモリ不足で止めたとき、
		// 既定の stop では systemd が unit ごと止め、ほかのターミナルもすべて終わる。continue は、止められた
		// プログラムだけを失う。engine 自身が止められたときは、Restart=on-failure が起動し直す。
		"OOMPolicy=continue\n" +
		"\n" +
		"[Install]\n" +
		"WantedBy=default.target\n", nil
}

// systemdExecStart は、unit のうち、executable を engine として起動する行である。
func systemdExecStart(executable string) (string, error) {
	if !filepath.IsAbs(executable) {
		return "", errors.New("service executable path is not absolute")
	}
	if containsControl(executable) {
		return "", errors.New("service executable path contains a control character")
	}
	escaped := strings.NewReplacer(
		`\`, `\\`,
		`"`, `\"`,
		`%`, `%%`,
		`$`, `$$`,
	).Replace(filepath.Clean(executable))
	return "ExecStart=\"" + escaped + "\" engine\n", nil
}

func (manager *linuxServiceManager) restartDefinition(context.Context) serviceRestartDefinition {
	return manager.definitionFile()
}
