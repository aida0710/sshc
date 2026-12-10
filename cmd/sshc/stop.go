package main

import (
	"context"
	"fmt"
	"runtime"
)

func runStop(ctx context.Context, environment commandEnvironment) int {
	stopped, err := stopEngineIfRunning(ctx, environment)
	if err != nil {
		return reportEngineUnreachable(ctx, err, environment.stderr)
	}
	if !stopped {
		fmt.Fprintln(environment.stdout, "sshc: no sshc engine is running")
		return 0
	}
	fmt.Fprintln(environment.stdout, "sshc: stopped the sshc engine")
	reportServiceLoginReminder(ctx, environment, newPlatformServiceManager)
	return 0
}

// stopEngineIfRunning は、動いている engine に停止を頼み、engine.lock が空くまで待つ。
// engine が動いていなければ、何もせず false を返す。
func stopEngineIfRunning(ctx context.Context, environment commandEnvironment) (stopped bool, err error) {
	if err := ctx.Err(); err != nil {
		return false, err
	}
	running, err := isEngineRunning(environment.stateDir)
	if err != nil || !running {
		return false, err
	}
	found, err := waitForReadyEngine(ctx, environment.stateDir, engineReadiness{timeout: backgroundReadyTimeout, client: environment.client})
	if err != nil {
		return false, err
	}
	if err := stopRunningEngine(ctx, environment.stateDir, found, environment.client, lockEngineStart); err != nil {
		return false, err
	}
	return true, nil
}

func reportServiceLoginReminder(ctx context.Context, environment commandEnvironment, managerForHome func(string) (engineServiceManager, error)) {
	if runtime.GOOS != "linux" && runtime.GOOS != "darwin" && runtime.GOOS != "windows" {
		return
	}
	manager, err := managerForHome(environment.home)
	if err != nil {
		return
	}
	serviceCtx, cancel := context.WithTimeout(ctx, connectTimeout)
	defer cancel()
	enabled, err := manager.StartsAtLogin(serviceCtx)
	if err == nil && enabled {
		fmt.Fprintln(environment.stderr, "sshc: the installed service will start the engine at your next login; run sshc service disable to keep it stopped")
	}
}
