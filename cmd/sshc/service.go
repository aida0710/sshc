package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"time"

	"sshc/internal/app"
)

var errUnmanagedServiceUnit = errors.New("the existing service definition is not managed by sshc")

// outdatedServiceDefinitionAdvice は、以前の版の sshc が書いた service の定義を、今の版で
// 書き直すよう案内する。sshc update はその定義の service を再起動しない。
const outdatedServiceDefinitionAdvice = "the service definition is from an older sshc; run `sshc service install` to update it"

// errOutdatedServiceDefinition は、sshc が書いた service の定義が以前の版の形のままで、
// 今の版の定義と一致しないことを表す。
var errOutdatedServiceDefinition = errors.New("the service definition is from an older sshc")

// serviceReadyTimeout is how long a service manager gets to answer or to start an engine it
// supervises. The logon task on Windows waits longer for its engine: see backgroundReadyTimeout.
const serviceReadyTimeout = 5 * time.Second

type serviceState uint8

const (
	serviceAbsent serviceState = iota
	serviceInactive
	serviceActive
	serviceUnmanaged
)

type engineServiceManager interface {
	InstallPlan(string) (string, error)
	Install(context.Context, string) error
	Status(context.Context) (serviceState, error)
	StartsAtLogin(context.Context) (bool, error)
	RestartPlan(string) (string, error)
	RestartIfActive(context.Context, string) (bool, error)
	// IsDefinitionOutdated は、sshc が書いた定義が以前の版の形のままかを返す。
	IsDefinitionOutdated() (bool, error)
	Disable(context.Context) (bool, error)
	DisablePlan() string
}

type serviceDependencies struct {
	manager    func(string) (engineServiceManager, error)
	executable func(context.Context) (string, error)
	confirm    actionConfirmer
	// engineStatus は、起動した engine の Vault の状態を読み、次にすることを選ぶために使う。
	engineStatus engineStatusReader
	// endingSessions は、確認に出す、engine が止まると終わるセッションを読む。
	endingSessions endingSessionsReader
	// stopEngine は、動いている engine を止めて、engine.lock が空くまで待つ。nil なら止めない。
	stopEngine func(context.Context) error
	// isEngineRunning は、home の engine が動いているかを返す。nil なら見ない。
	isEngineRunning func(home string) bool
}

func defaultServiceDependencies() serviceDependencies {
	return serviceDependencies{
		isEngineRunning: isHomeEngineRunning,
		manager:         newPlatformServiceManager,
		executable:      managedServiceExecutable,
		confirm:         systemActionConfirmer,
		engineStatus:    readEngineStatus,
		endingSessions:  readEndingSessions,
	}
}

// managedServiceExecutable は更新後も同じ場所を指す管理元の安定パスだけを返す。
// source buildや手動copyを推測で自動起動へ登録しない境界はupdateと同じである。
func managedServiceExecutable(ctx context.Context) (string, error) {
	executable, err := os.Executable()
	if err != nil {
		return "", fmt.Errorf("find this executable: %w", err)
	}
	found, err := detectInstallation(executable)
	if err != nil {
		return "", fmt.Errorf("inspect this installation: %w", err)
	}
	return managedInstallationExecutable(ctx, found, systemInstallationCommands{})
}

// serviceRun は、`sshc service <action>` の 1 回の実行である。
type serviceRun struct {
	// action は install、status、restart、disable のどれかである。
	action string
	// yes は、変更の確認を省く。
	yes          bool
	home         string
	stdout       io.Writer
	stderr       io.Writer
	dependencies serviceDependencies
}

func runService(ctx context.Context, run serviceRun) int {
	manager, err := run.dependencies.manager(run.home)
	if err != nil {
		fmt.Fprintf(run.stderr, "sshc: service is unavailable: %v\n", err)
		return exitFailure
	}
	switch run.action {
	case "install":
		return run.install(ctx, manager)
	case "status":
		return run.status(ctx, manager)
	case "restart":
		return run.restart(ctx, manager)
	case "disable":
		return run.disable(ctx, manager)
	default:
		fmt.Fprintln(run.stderr, "sshc: invalid service action")
		return exitUsage
	}
}

// install は、安定したパスの実行ファイルを service に登録して起動する。
func (run serviceRun) install(ctx context.Context, manager engineServiceManager) int {
	executable, err := run.dependencies.executable(ctx)
	if err != nil {
		fmt.Fprintf(run.stderr, "sshc: choose a stable service executable: %v\n", err)
		return exitFailure
	}
	plan, err := manager.InstallPlan(executable)
	if err != nil {
		fmt.Fprintf(run.stderr, "sshc: plan service installation: %v\n", err)
		return exitFailure
	}
	fmt.Fprintf(run.stdout, "sshc: %s; a running engine is stopped first, and existing connections and transfers will be interrupted\n", plan)
	if confirmed, code := run.confirm(ctx); !confirmed {
		return code
	}
	if err := run.stopEngineBeforeInstall(ctx, manager); err != nil {
		if errors.Is(ctx.Err(), context.Canceled) {
			return exitInterrupted
		}
		fmt.Fprintf(run.stderr, "sshc: install service: stop the running engine: %v\n", err)
		return exitFailure
	}
	if err := manager.Install(ctx, executable); err != nil {
		if errors.Is(ctx.Err(), context.Canceled) {
			return exitInterrupted
		}
		if errors.Is(err, errUnmanagedServiceUnit) {
			fmt.Fprintln(run.stderr, "sshc: a service definition already exists and is not managed by sshc")
			fmt.Fprintln(run.stderr, "sshc: move or remove it yourself before running `sshc service install`")
		} else {
			fmt.Fprintf(run.stderr, "sshc: install service: %v\n", err)
		}
		return exitFailure
	}
	fmt.Fprintln(run.stdout, "sshc: service installed and started")
	if advice := vaultNextStep(ctx, run.dependencies.engineStatus, run.home); advice != "" {
		fmt.Fprintf(run.stdout, "sshc: %s\n", advice)
	}
	return 0
}

// stopEngineBeforeInstall は、動いている engine を止める。engine がサービスの外で動いたままだと、
// 登録したサービスの engine は engine.lock を取れずに落ち続け、登録だけが残る。手書きの定義がある
// マシンでは、登録を断るので、engine にも触らない。
func (run serviceRun) stopEngineBeforeInstall(ctx context.Context, manager engineServiceManager) error {
	if run.dependencies.stopEngine == nil {
		return nil
	}
	state, err := manager.Status(ctx)
	if err != nil || state == serviceUnmanaged {
		// 状態を読めない理由と、手書きの定義を断る文は、このあとの Install が出す。
		return nil
	}
	return run.dependencies.stopEngine(ctx)
}

// status は、service が登録されているか、動いているかを出す。
func (run serviceRun) status(ctx context.Context, manager engineServiceManager) int {
	state, err := manager.Status(ctx)
	if err != nil {
		if errors.Is(ctx.Err(), context.Canceled) {
			return exitInterrupted
		}
		fmt.Fprintf(run.stderr, "sshc: inspect service: %v\n", err)
		return exitFailure
	}
	switch state {
	case serviceAbsent:
		fmt.Fprintln(run.stdout, "sshc: service is not installed")
		return 0
	case serviceInactive:
		fmt.Fprintln(run.stdout, "sshc: managed service is installed but inactive")
		if serviceSupervisesEngine && run.dependencies.isEngineRunning != nil && run.dependencies.isEngineRunning(run.home) {
			fmt.Fprintf(run.stdout, "sshc: %s\n", engineOutsideServiceAdvice)
		}
	case serviceActive:
		fmt.Fprintln(run.stdout, "sshc: managed service is active")
	case serviceUnmanaged:
		fmt.Fprintln(run.stderr, "sshc: a service definition exists but is not managed by sshc")
		return exitFailure
	default:
		fmt.Fprintln(run.stderr, "sshc: inspect service: unknown service state")
		return exitFailure
	}
	if detailed, ok := manager.(interface {
		StatusDetail(context.Context) (string, error)
	}); ok {
		detail, err := detailed.StatusDetail(ctx)
		if err != nil {
			fmt.Fprintf(run.stderr, "sshc: inspect service: %v\n", err)
			return exitFailure
		}
		fmt.Fprintf(run.stdout, "sshc: %s\n", detail)
	}
	outdated, err := manager.IsDefinitionOutdated()
	if err != nil {
		fmt.Fprintf(run.stderr, "sshc: inspect service: %v\n", err)
		return exitFailure
	}
	if outdated {
		fmt.Fprintf(run.stdout, "sshc: %s\n", outdatedServiceDefinitionAdvice)
	}
	return 0
}

// disable は、sshc が登録した service を止めて、登録を消す。sshc が登録したので
// ない定義には触らない。
func (run serviceRun) disable(ctx context.Context, manager engineServiceManager) int {
	state, err := manager.Status(ctx)
	if err != nil {
		if errors.Is(ctx.Err(), context.Canceled) {
			return exitInterrupted
		}
		if errors.Is(err, errUnmanagedServiceUnit) || state == serviceUnmanaged {
			fmt.Fprintln(run.stderr, "sshc: refusing to remove the service definition because it is not managed by sshc")
		} else {
			fmt.Fprintf(run.stderr, "sshc: inspect service before disabling it: %v\n", err)
		}
		return exitFailure
	}
	if state == serviceAbsent {
		fmt.Fprintln(run.stdout, "sshc: service is not installed; nothing changed")
		return 0
	}
	if state == serviceUnmanaged {
		fmt.Fprintln(run.stderr, "sshc: refusing to remove the service definition because it is not managed by sshc")
		return exitFailure
	}
	fmt.Fprintf(run.stdout, "sshc: %s\n", manager.DisablePlan())
	if confirmed, code := run.confirm(ctx); !confirmed {
		return code
	}
	removed, err := manager.Disable(ctx)
	if err != nil {
		if errors.Is(ctx.Err(), context.Canceled) {
			return exitInterrupted
		}
		if errors.Is(err, errUnmanagedServiceUnit) {
			fmt.Fprintln(run.stderr, "sshc: refusing to remove the service definition because it is not managed by sshc")
		} else {
			fmt.Fprintf(run.stderr, "sshc: disable service: %v\n", err)
		}
		return exitFailure
	}
	if removed {
		fmt.Fprintln(run.stdout, "sshc: service stopped, disabled, and removed")
	} else {
		fmt.Fprintln(run.stdout, "sshc: service is not installed; nothing changed")
	}
	return 0
}

// confirm は、出した計画を進めてよいかを尋ねる。
func (run serviceRun) confirm(ctx context.Context) (bool, int) {
	return confirmChange(ctx, changeConfirmation{
		yes: run.yes, confirmer: run.dependencies.confirm, stdout: run.stdout, stderr: run.stderr,
		home: run.home, endingSessions: run.dependencies.endingSessions,
		// install は、サービスの外で動く engine とも入れ替えるので、先に止める。シェルは残らない。
		restarts: run.action == "restart",
	})
}

// isHomeEngineRunning は、home の engine.lock を engine が持っているかを返す。確かめられなければ false。
func isHomeEngineRunning(home string) bool {
	stateDir, err := app.StateDir(home)
	if err != nil {
		return false
	}
	running, err := isEngineRunning(stateDir)
	return err == nil && running
}
