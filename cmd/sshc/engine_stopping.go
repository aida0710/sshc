package main

import (
	"fmt"

	"sshc/internal/handoff"
)

// engineStillStopping は、止まる処理を始めた engine が、まだ engine.lock を手放していないことを表す。「動いていない」
// と案内すると、ユーザーが打つ `sshc` は engine.lock に阻まれ、残っているプロセスにも辿り着けない。
type engineStillStopping struct {
	pid   int
	cause error
}

func (e engineStillStopping) Error() string {
	return fmt.Sprintf("the sshc engine (pid %d) has not finished stopping, so another one cannot start yet; try again in a moment, and end that process if it never finishes", e.pid)
}

// Unwrap は engineNotRunning を返す。要求に答える engine が無いことは同じなので、--json の種別は変えない。
func (e engineStillStopping) Unwrap() error { return e.cause }

// explainUnfinishedStop は、engine が動いていないという err を、止まる処理の途中の engine が残っていれば、それを
// 伝える誤りに直す。
//
// engine.lock を確かめるのは、止まり始めた印があるときだけにする。確かめるあいだ短く持つので、engine の起動を
// 待つループの中で呼ぶと、起動する engine のロックを奪うことがある。
func explainUnfinishedStop(stateDir string, err error) error {
	if !isEngineNotRunning(err) {
		return err
	}
	pid, stopping := handoff.StoppingPID(stateDir)
	if !stopping {
		return err
	}
	if running, lockErr := isEngineRunning(stateDir); lockErr != nil || !running {
		return err
	}
	return engineStillStopping{pid: pid, cause: err}
}
