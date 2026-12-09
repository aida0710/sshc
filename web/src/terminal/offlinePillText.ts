import type { TerminalSession } from "../api/terminalSessions";
import type { Translate } from "../i18n/context";
import { exitText } from "./exitText";
import type { EndedCover } from "./offlineCover";
import { terminalProblemKey } from "./sessions";
import { exitCodeUnknown, exitedAbnormally, knownProblemText, sessionStateText } from "./sessionStatus";

// EndedPillText は、終わったセッションの知らせ（TerminalOfflinePill）の文である。heading は何が起きたか、detail は
// 1行に収まる短い理由（無ければ undefined）、full は理由の全文（ツールチップ。無ければ undefined）。failed は、失敗で
// 終わったか（印と枠を赤にする）。
export type EndedPillText = { heading: string; detail: string | undefined; full: string | undefined; failed: boolean };

// endedPillText は、終わったセッションの知らせの文を決める。reconnectFailed は、［再接続］が断られたか。
export function endedPillText(t: Translate, { cover, session, reconnectFailed }: {
  cover: EndedCover;
  session: TerminalSession;
  reconnectFailed: boolean;
}): EndedPillText {
  const full = session.problem === "" ? undefined : t(terminalProblemKey(session.problem));
  const gaveUp = reconnectFailed ? t("terminal.offlineReconnectGaveUp") : undefined;
  switch (cover.kind) {
    case "disconnected":
      return { heading: t("terminal.offlineDisconnected"), detail: gaveUp ?? disconnectedReason(t, session), full, failed: true };
    case "not-connected":
      return { heading: t("terminal.offlineNotConnected"), detail: gaveUp ?? knownProblemText(t, session.problem), full, failed: true };
    case "link-gone":
      return { heading: t("terminal.offlineDisconnected"), detail: t("terminal.offlineGone"), full: undefined, failed: true };
    case "ended": {
      const failed = exitedAbnormally(session);
      // ふつうに終わったときは、終了コード0とは言わない。
      return {
        heading: t("terminal.offlineEnded"),
        detail: gaveUp ?? (failed ? exitReason(t, session) : undefined),
        full: failed && session.exited !== undefined ? exitText(t, session.exited, session) : undefined,
        failed,
      };
    }
  }
}

// disconnectedReason は、切断されたセッションの短い理由である。接続先が切っただけのときは、見出しで足りる。
function disconnectedReason(t: Translate, session: TerminalSession): string | undefined {
  if (session.problem === "reconnect_stopped") return t("terminal.offlineReconnectStopped");
  if (session.problem === "") return undefined;
  return t("terminal.offlineReconnectGaveUp");
}

// exitReason は、失敗で終わったセッションの短い理由（終了コード3、シグナルで終了、開いてすぐ終了）である。終了コードが
// 分からないだけのときは、見出しのほかに言うことが無い。
function exitReason(t: Translate, session: TerminalSession): string | undefined {
  if (session.exited?.code === exitCodeUnknown && session.exited.signal === "") return undefined;
  return sessionStateText(t, session);
}
