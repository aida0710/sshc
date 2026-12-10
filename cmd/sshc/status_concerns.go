package main

import (
	"context"
	"fmt"
	"runtime"

	"sshc/internal/handoff"
)

// serviceSupervisesEngine は、この OS のサービス（systemd、launchd）が、落ちた engine を起動し直すかで
// ある。そのサービスは、外で動く engine と engine.lock を取り合って落ち続ける。Windows のタスクは
// engine を見張らないので、取り合わない。
const serviceSupervisesEngine = runtime.GOOS == "linux" || runtime.GOOS == "darwin"

// engineOutsideServiceAdvice は、サービスを登録したマシンで、engine がサービスの外で動いているときの
// 案内である。
const engineOutsideServiceAdvice = "the engine is running outside the managed service, so the service cannot start its own engine and sshc update does not replace this one; run `sshc restart` to move it under the service"

// reportEngineConcerns は、動いている engine について、放っておくと困ることを標準エラー出力へ出す。
//
// どちらも、engine は応答するので、ほかの表示からは気づけない。古い engine が動き続けていても、
// サービスが engine.lock を取れずに落ち続けていても、sshc status の表は変わらない。
func reportEngineConcerns(ctx context.Context, environment commandEnvironment, answer handoff.EngineStatus) {
	if answer.Version != version {
		// どちらが古いかは判定しない。更新したあとなら、engine を起動し直せば同じバージョンになる。
		fmt.Fprintf(environment.stderr, "sshc: the engine is %s and this sshc is %s; if you updated sshc, run `sshc restart` so the engine uses the installed version\n", answer.Version, version)
	}
	if isEngineOutsideInstalledService(ctx, environment) {
		fmt.Fprintf(environment.stderr, "sshc: %s\n", engineOutsideServiceAdvice)
	}
}

// isEngineOutsideInstalledService は、engine が動いているマシンで、sshc が登録したサービスが動いて
// いないかを返す。サービスの状態を読めないときは false を返す。
func isEngineOutsideInstalledService(ctx context.Context, environment commandEnvironment) bool {
	if !serviceSupervisesEngine || environment.serviceManager == nil {
		return false
	}
	manager, err := environment.serviceManager(environment.home)
	if err != nil {
		return false
	}
	serviceCtx, cancel := context.WithTimeout(ctx, connectTimeout)
	defer cancel()
	state, err := manager.Status(serviceCtx)
	return err == nil && state == serviceInactive
}
