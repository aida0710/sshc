//go:build linux || darwin

package main

import (
	"context"
	"fmt"
	"os"
	"path/filepath"

	"sshc/internal/app"
)

// restartManagedServiceAfterUpdate は、sshc service install で登録した service が今回の
// 実行ファイルを指していて、動いていれば、新しい版で再起動する。起動の失敗で止まっていれば
// （前の版が起動のたびに落ちた）、新しい版で起動し直す。ユーザーが止めた service は起動しない。
//
// 定義ファイルが今回の実行ファイルを指すかは、ツール（systemctl、launchctl）を探す前に
// 確かめる。service を登録していないマシンでは、ツールが無くても sshc update を妨げない。
// sshc が書いた定義が以前の版の形のままなら、再起動せずに errOutdatedServiceDefinition を返す。
func restartManagedServiceAfterUpdate(ctx context.Context, executable string) (bool, error) {
	home, err := os.UserHomeDir()
	if err != nil {
		return false, fmt.Errorf("resolve home directory: %w", err)
	}
	if !filepath.IsAbs(home) {
		return false, nil
	}
	manager := newServiceManagerWithoutTool(filepath.Clean(home))
	definition := manager.definitionFile()
	matches, err := definition.matches(executable)
	if err != nil {
		return false, err
	}
	if !matches {
		// 手書きの定義、別の導入を指す定義、定義が無いマシンには触らない。
		registered, err := definition.registers(executable)
		if err != nil || !registered {
			return false, err
		}
	}
	if err := manager.resolveTool(); err != nil {
		return false, err
	}
	restarted, err := restartActiveService(ctx, manager, serviceRestartAfterUpdate{executable: executable, isCurrentDefinition: matches})
	if err != nil || restarted {
		return restarted, err
	}
	stateDir, err := app.StateDir(home)
	if err != nil {
		return false, err
	}
	return startFailedServiceUnlessEngineRuns(ctx, manager, serviceStartAfterUpdate{stateDir: stateDir, executable: executable})
}

// updatedService は、更新のあとで再起動する service の manager である。
type updatedService interface {
	Status(context.Context) (serviceState, error)
	Install(context.Context, string) error
	RestartIfActive(context.Context, string) (bool, error)
	rewriteDefinition(context.Context, string) error
}

// serviceRestartAfterUpdate は、更新のあとで再起動する service の実行ファイルと、定義の形である。
type serviceRestartAfterUpdate struct {
	executable string
	// isCurrentDefinition は、定義が今のバージョンの形かである。false なら、以前のバージョンの sshc が
	// 書いた形で、同じ実行ファイルを指している。
	isCurrentDefinition bool
}

// restartActiveService は、動いている service を、入れたばかりの実行ファイルで再起動する。
//
// 定義が以前のバージョンの形なら、今の形に書き直す。service が動いていれば、書き直した定義で起動し
// 直す。動いていなければ、定義を書き直すだけで起動しない。ユーザーが止めた service を、更新で勝手に
// 起動しないためである。
func restartActiveService(ctx context.Context, service updatedService, restart serviceRestartAfterUpdate) (bool, error) {
	if restart.isCurrentDefinition {
		return service.RestartIfActive(ctx, restart.executable)
	}
	state, err := service.Status(ctx)
	if err != nil {
		return false, err
	}
	if state != serviceActive {
		return false, service.rewriteDefinition(ctx, restart.executable)
	}
	if err := service.Install(ctx, restart.executable); err != nil {
		return false, err
	}
	return true, nil
}

// failedServiceStarter は、起動の失敗で止まった service を起動し直せる manager である。
type failedServiceStarter interface {
	StartIfFailed(context.Context, string) (bool, error)
}

// serviceStartAfterUpdate は、更新のあとで起動し直す service の engine の置き場と実行ファイルである。
type serviceStartAfterUpdate struct {
	stateDir   string
	executable string
}

// startFailedServiceUnlessEngineRuns は、起動の失敗で止まった service を起動し直す。engine が
// 動いていれば、起動しない。
//
// service が動いていないのに engine が動いているなら、その engine は service の外にいる。service が
// 止まったのは engine.lock を取れなかったからで、起動しても同じ理由で落ちる。sshc update は外の engine を
// 止めないので、ここでは何もせず、呼び出し側が sshc restart を案内する。
func startFailedServiceUnlessEngineRuns(ctx context.Context, starter failedServiceStarter, start serviceStartAfterUpdate) (bool, error) {
	running, err := isEngineRunning(start.stateDir)
	if err != nil || running {
		return false, err
	}
	return starter.StartIfFailed(ctx, start.executable)
}
