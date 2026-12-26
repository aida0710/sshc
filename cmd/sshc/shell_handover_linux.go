package main

import (
	"context"
	"log/slog"
	"strings"

	"sshc/internal/app"
	"sshc/internal/shellhandover"
)

// newShellHandover は、ローカルのシェルを次の engine へ渡す窓口を返す。シェルを残せる unit で動いていなければ nil。
// 使えなくても engine は止めない。シェルが、engine と一緒に終わるだけである。
func newShellHandover(logger *slog.Logger) app.ShellHandover {
	handover, err := shellhandover.Receive(shellhandover.Options{Logger: logger, IsRestarting: isUnitRestarting})
	if err != nil {
		logger.Warn("local shells will end when the engine restarts", "error", err)
		return nil
	}
	if handover == nil {
		return nil
	}
	return handover
}

// isUnitRestarting は、systemd が unit を起動し直している途中かを返す。systemctl try-restart の仕事も restart と出る。
func isUnitRestarting(ctx context.Context, unit string) bool {
	manager := newServiceManagerWithoutTool("/")
	if manager.resolveTool() != nil {
		return false
	}
	result, err := manager.runner.Run(ctx, "--user", "list-jobs", "--no-legend", "--no-pager", unit)
	return err == nil && result.ExitCode == 0 && listsRestartJob(string(result.Output), unit)
}

// listsRestartJob は、systemctl list-jobs の出力に、unit を起動し直す仕事があるかを返す。1行は、番号、unit、仕事の種類、
// 状態の順に並ぶ。
func listsRestartJob(output, unit string) bool {
	for line := range strings.Lines(output) {
		if fields := strings.Fields(line); len(fields) >= 3 && fields[1] == unit && fields[2] == "restart" {
			return true
		}
	}
	return false
}
