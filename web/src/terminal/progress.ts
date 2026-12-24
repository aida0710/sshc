import type { TerminalSession } from "../api/terminalSessions";
import type { Translate } from "../i18n/context";
import { connectionStageText } from "../shell/connectionStageText";

// connectionProgressText は、つながるのを待っているセッションの段階の文である。nameShown は、文のすぐ上か隣にもう出ている名前。
export function connectionProgressText(t: Translate, session: TerminalSession, nameShown = ""): string {
  const progress = session.progress;
  if (progress === undefined) {
    return session.state === "connected" ? t("terminal.connected") : t("terminal.connecting");
  }
  return connectionStageText(t, progress, nameShown);
}
