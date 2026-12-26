package app

import (
	"context"
	"log/slog"

	"sshc/internal/terminal"
	"sshc/internal/terminalrestore"
)

// ターミナルが終わった理由は、あとから聞かれる。画面の行は閉じると消えるので、engine のログに残す。
// 残すのは terminal.SessionEvent が載せるものだけである。

// logSessionEvents は、セッションに起きたことを1行ずつログに書く。
func logSessionEvents(logger *slog.Logger) func(terminal.SessionEvent) {
	if logger == nil {
		return nil
	}
	return func(event terminal.SessionEvent) {
		attributes := []any{"session", event.SessionID, "kind", event.SessionKind}
		if event.Alias != "" {
			attributes = append(attributes, "alias", event.Alias)
		}
		if event.Problem != "" {
			attributes = append(attributes, "problem", event.Problem)
		}
		if event.Kind == terminal.SessionEnded {
			attributes = append(attributes, "endedBy", event.EndedBy, "exitCode", event.ExitCode)
			if event.Signal != "" {
				attributes = append(attributes, "signal", event.Signal)
			}
		}
		logger.Info("terminal "+string(event.Kind), attributes...)
	}
}

// logRestoreOffer は、前の engine が残したセッションの数を書く。起動し直したあとに開き直しの案内が出たかを、
// 画面を見ていなくても確かめられるようにする。
func logRestoreOffer(logger *slog.Logger, restore *terminalrestore.Service) {
	if logger == nil || restore == nil {
		return
	}
	if waiting := len(restore.Offer()); waiting > 0 {
		logger.Info("terminals of the previous engine can be reopened", "terminals", waiting)
	}
}

// logStopping は、engine が止まり始めた理由と、それで終わるセッションの数を書く。asked は、シグナルが取り消す
// context である。取り消されていなければ、CLI か画面が止めるよう頼んだことになる。
func logStopping(logger *slog.Logger, asked context.Context, terminals *terminal.Registry) {
	if logger == nil {
		return
	}
	reason := "requested"
	if asked.Err() != nil {
		reason = context.Cause(asked).Error()
	}
	running := 0
	for _, session := range terminals.Sessions() {
		if session.Exited == nil {
			running++
		}
	}
	logger.Info("engine stopping", "reason", reason, "terminals", running)
}
