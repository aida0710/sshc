package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"time"

	"sshc/internal/enginelog"
	"sshc/internal/handoff"
)

// backgroundReadyTimeout is how long to wait for an engine that starts on its own: in the
// background, or by the logon task on Windows. Its start includes first-use storage
// initialization and antivirus scanning on Windows, which took up to 17 s on a Windows 11 VM with
// every core busy. Nothing bounds that work, so this only ends the wait for an engine stuck alive.
const backgroundReadyTimeout = 20 * time.Second

type backgroundEngineStarter func() (*detachedProcess, error)

// errServiceStillChangingState は、停止か起動の途中のサービスが、待つ上限までに engine を起動
// しなかったことを表す。unit は、残った子プロセスを止め終えるまで起動へ進まない。
var errServiceStillChangingState = errors.New("the sshc service is still starting or stopping, so its engine is not ready; try again in a moment, or inspect it with sshc service status")

func isEngineRunning(stateDir string) (bool, error) {
	release, err := lockEngineStart(stateDir)
	if errors.Is(err, errEngineRunning) {
		return true, nil
	}
	if err != nil {
		return false, err
	}
	return false, release()
}

func ensureBackgroundEngine(ctx context.Context, environment commandEnvironment, start backgroundEngineStarter) (handoff.Handoff, error) {
	if err := ctx.Err(); err != nil {
		return handoff.Handoff{}, err
	}
	running, err := isEngineRunning(environment.stateDir)
	if err != nil {
		return handoff.Handoff{}, err
	}
	if !running && environment.startUnderService != nil {
		started, err := environment.startUnderService(ctx)
		if err != nil {
			return handoff.Handoff{}, fmt.Errorf("start the sshc engine under its service: %w", err)
		}
		if started {
			fmt.Fprintln(environment.stderr, "sshc: started the sshc engine under its service")
			return waitForReadyEngine(ctx, environment.stateDir, engineReadiness{client: environment.client, timeout: backgroundReadyTimeout})
		}
	}
	readyCtx, cancel := context.WithTimeout(ctx, backgroundReadyTimeout)
	defer cancel()
	deadline, _ := readyCtx.Deadline()
	readiness := engineReadiness{client: environment.client}
	waitingForService := false
	switch {
	case running:
		if found, err := verifiedHandoff(readyCtx, environment.stateDir, environment.client); err == nil {
			return found, nil
		}
	case environment.isServiceChangingState != nil && environment.isServiceChangingState(readyCtx):
		// サービスの外で起動すると engine.lock を先に取り、サービスの engine は起動のたびに落ち続ける。
		fmt.Fprintln(environment.stderr, "sshc: the sshc service is starting or stopping; waiting for it to start the engine")
		waitingForService = true
	default:
		process, err := start()
		if err != nil {
			return handoff.Handoff{}, err
		}
		defer process.release()
		fmt.Fprintf(environment.stderr, "sshc: started the sshc engine in the background (log: %s)\n", enginelog.Path(environment.stateDir))
		readiness.process = process
		readiness.mainPID = func(context.Context) int { return process.pid }
	}
	// Include the first proof request and process creation in the same startup budget.
	readiness.timeout = time.Until(deadline)
	found, err := waitForReadyEngine(ctx, environment.stateDir, readiness)
	if waitingForService && err != nil && !errors.Is(err, context.Canceled) {
		return handoff.Handoff{}, errServiceStillChangingState
	}
	var exited *engineExitedError
	if errors.As(err, &exited) {
		return handoff.Handoff{}, withEngineLogTail(err, environment.stateDir)
	}
	return found, err
}

// withEngineLogTail adds the end of the engine log to the failure of an engine that exited: the
// log says why, and the process has nowhere else to say it.
func withEngineLogTail(failure error, stateDir string) error {
	tail, err := enginelog.Tail(enginelog.Path(stateDir))
	if err != nil {
		return fmt.Errorf("%w; cannot read engine log: %v", failure, err)
	}
	return fmt.Errorf("%w\n%s", failure, tail)
}

func startBackgroundEngine() (*detachedProcess, error) {
	executable, err := os.Executable()
	if err != nil {
		return nil, err
	}
	return startLoggedEngine(engineProcessCommand{executable: executable, arguments: []string{"engine", "--background"}, environment: os.Environ()})
}

type engineProcessCommand struct {
	executable  string
	arguments   []string
	environment []string
}

func startLoggedEngine(invocation engineProcessCommand) (*detachedProcess, error) {
	// The engine opens its own log; the launcher inherits no log handles.
	return startDetachedProcess(func() *exec.Cmd {
		command := exec.Command(invocation.executable, invocation.arguments...)
		command.Env = invocation.environment
		return command
	})
}
