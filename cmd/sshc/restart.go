package main

import (
	"context"
	"errors"
	"fmt"
)

// restartDependencies は、sshc restart が外に頼む処理である。
type restartDependencies struct {
	manager    func(string) (engineServiceManager, error)
	executable func(context.Context) (string, error)
	confirm    actionConfirmer
	// startBackground は、サービスを登録していないマシンで engine を起動する。
	startBackground backgroundEngineStarter
	// engineStatus は、起動した engine の Vault の状態を読み、次にすることを選ぶために使う。
	engineStatus engineStatusReader
	// endingSessions は、確認に出す、engine が止まると終わるセッションを読む。
	endingSessions endingSessionsReader
}

func defaultRestartDependencies() restartDependencies {
	return restartDependencies{
		manager:         newPlatformServiceManager,
		executable:      managedServiceExecutable,
		confirm:         systemActionConfirmer,
		startBackground: startBackgroundEngine,
		engineStatus:    readEngineStatus,
		endingSessions:  readEndingSessions,
	}
}

// restartRun は、`sshc restart` の 1 回の実行である。
type restartRun struct {
	// yes は、変更の確認を省く。
	yes          bool
	environment  commandEnvironment
	dependencies restartDependencies
}

// runRestart は、engine を、このマシンで登録した動かし方で起動し直す。sshc が登録したサービスが
// あればサービスで、無ければバックグラウンドで起動する。
//
// sshc service restart と違い、engine がどう動いていたかを問わない。サービスを登録したマシンで
// engine がサービスの外で動いていると、サービスの engine は engine.lock を取れずに落ち続ける。
// その engine を止めてサービスで起動し直せるのは、この入口だけである。
func runRestart(ctx context.Context, run restartRun) int {
	manager, state, err := run.installedService(ctx)
	if err != nil {
		return run.fail(ctx, fmt.Errorf("inspect service: %w", err))
	}
	switch state {
	case serviceUnmanaged:
		fmt.Fprintln(run.environment.stderr, "sshc: refusing to restart the engine because its service definition is not managed by sshc")
		fmt.Fprintln(run.environment.stderr, "sshc: restart it with the service manager that runs it")
		return exitFailure
	case serviceAbsent:
		return run.restartInBackground(ctx)
	}
	return run.restartUnderService(ctx, manager)
}

// installedService は、登録されたサービスの manager とその状態を返す。サービスを扱えないマシン
// （対応していない OS、systemctl や launchctl が無い）は、登録が無いものとして扱う。
func (run restartRun) installedService(ctx context.Context) (engineServiceManager, serviceState, error) {
	manager, err := run.dependencies.manager(run.environment.home)
	if err != nil {
		return nil, serviceAbsent, nil
	}
	state, err := manager.Status(ctx)
	return manager, state, err
}

// restartUnderService は、動いているサービスを再起動する。サービスが動いていなければ、サービスの
// 外の engine を止めてから、サービスを起動する。
func (run restartRun) restartUnderService(ctx context.Context, manager engineServiceManager) int {
	executable, err := run.dependencies.executable(ctx)
	if err != nil {
		return run.fail(ctx, fmt.Errorf("choose a stable service executable: %w", err))
	}
	rewritesDefinition, err := needsDefinitionRewrite(manager, executable)
	if err != nil {
		return writeServiceRestartFailure(ctx, run.environment.stderr, err)
	}
	plan := "sshc: restart the sshc engine under the managed service using %s; an engine running outside the service is stopped first; existing connections and transfers will be interrupted\n"
	if rewritesDefinition {
		plan = "sshc: rewrite the service definition from an older sshc and restart the sshc engine under the managed service using %s; existing connections and transfers will be interrupted\n"
	}
	fmt.Fprintf(run.environment.stdout, plan, executable)
	if confirmed, code := run.confirm(ctx); !confirmed {
		return code
	}
	restarted, err := restartRunningService(ctx, manager, runningServiceRestart{executable: executable, rewritesDefinition: rewritesDefinition})
	if err != nil {
		return writeServiceRestartFailure(ctx, run.environment.stderr, err)
	}
	if !restarted {
		if err := run.startStoppedService(ctx, manager, executable); err != nil {
			return run.fail(ctx, err)
		}
	}
	return run.reportRestarted(ctx)
}

// runningServiceRestart は、動いているサービスを起動し直すときの、登録する実行ファイルと、定義を書き直すかである。
type runningServiceRestart struct {
	executable         string
	rewritesDefinition bool
}

// restartRunningService は、動いているサービスを、サービスの管理ツールに起動し直させる。サービスが動いていなければ
// false を返す。
//
// 定義を書き直すときも、engine を API で先に止めない。先に止めた engine は、起動し直す途中だと分からず、ローカルのシェルを
// 次の engine へ渡さずに終わらせる。
func restartRunningService(ctx context.Context, manager engineServiceManager, restart runningServiceRestart) (bool, error) {
	if !restart.rewritesDefinition {
		return manager.RestartIfActive(ctx, restart.executable)
	}
	state, err := manager.Status(ctx)
	if err != nil || state != serviceActive {
		return false, err
	}
	return true, manager.Install(ctx, restart.executable)
}

// needsDefinitionRewrite は、sshc restart が進めてよい定義かを確かめ、定義を今の形に書き直す必要が
// あるかを返す。進めてよいのは、この導入の実行ファイルを起動する、sshc が書いた定義だけである。
// 以前のバージョンの形の定義は、起動し直すときに今の形に書き直す。
func needsDefinitionRewrite(manager engineServiceManager, executable string) (bool, error) {
	// 計画の文は使わない。定義がこの導入の実行ファイルを指す今の形かを、止める前に確かめる。
	_, err := manager.RestartPlan(executable)
	if !errors.Is(err, errOutdatedServiceDefinition) {
		return false, err
	}
	registry, ok := manager.(interface {
		RegistersExecutable(string) (bool, error)
	})
	if !ok {
		return false, err
	}
	registered, registryErr := registry.RegistersExecutable(executable)
	if registryErr != nil || !registered {
		return false, errors.Join(err, registryErr)
	}
	return true, nil
}

// startStoppedService は、動いている engine を止めてから、サービスを起動する。
func (run restartRun) startStoppedService(ctx context.Context, manager engineServiceManager, executable string) error {
	if _, err := stopEngineIfRunning(ctx, run.environment); err != nil {
		return fmt.Errorf("stop the engine running outside the service: %w", err)
	}
	// 定義は、今の形で書き直される。今の形の定義なら同じ中身になる。起動の手順を install と分けない。
	if err := manager.Install(ctx, executable); err != nil {
		return fmt.Errorf("start the managed service: %w", err)
	}
	return nil
}

// restartInBackground は、動いている engine を止めて、バックグラウンドで起動する。
func (run restartRun) restartInBackground(ctx context.Context) int {
	fmt.Fprintln(run.environment.stdout, "sshc: stop the running sshc engine and start it again in the background; existing connections and transfers will be interrupted")
	if confirmed, code := run.confirm(ctx); !confirmed {
		return code
	}
	if _, err := stopEngineIfRunning(ctx, run.environment); err != nil {
		return reportEngineUnreachable(ctx, err, run.environment.stderr)
	}
	if _, err := ensureBackgroundEngine(ctx, run.environment, run.dependencies.startBackground); err != nil {
		return reportEngineUnreachable(ctx, err, run.environment.stderr)
	}
	return run.reportRestarted(ctx)
}

func (run restartRun) reportRestarted(ctx context.Context) int {
	fmt.Fprintln(run.environment.stdout, "sshc: restarted the sshc engine")
	if advice := vaultNextStep(ctx, run.dependencies.engineStatus, run.environment.home); advice != "" {
		fmt.Fprintf(run.environment.stdout, "sshc: %s\n", advice)
	}
	return 0
}

func (run restartRun) fail(ctx context.Context, err error) int {
	if errors.Is(ctx.Err(), context.Canceled) || errors.Is(err, context.Canceled) {
		return exitInterrupted
	}
	fmt.Fprintf(run.environment.stderr, "sshc: restart the engine: %v\n", err)
	return exitFailure
}

// confirm は、出した計画を進めてよいかを尋ねる。
func (run restartRun) confirm(ctx context.Context) (bool, int) {
	return confirmChange(ctx, changeConfirmation{
		yes: run.yes, confirmer: run.dependencies.confirm, stdout: run.environment.stdout, stderr: run.environment.stderr,
		home: run.environment.home, endingSessions: run.dependencies.endingSessions, restarts: true,
	})
}
