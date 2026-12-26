import { useCallback } from "react";
import type { TerminalSession, TerminalSessionsApi } from "../api/terminalSessions";
import { useTranslate } from "../i18n/context";
import { useLoad } from "../ui/useLoad";
import { unfinishedProgramStatus } from "./programStatus";
import { SessionNamesList } from "./SessionNamesList";

// EndingSessionsList は、確認の中で、その操作で終わるセッションの名前を並べる。本数だけではどれが終わるか分からない
// ので、同意する前に確かめられるようにする。もう終わったセッションは失うものが無いので出さない。プログラムが作業中か
// ユーザーを待っているものは、長い一覧に隠れないよう先に並べる。
export function EndingSessionsList({ sessions }: { sessions: TerminalSession[] }) {
  const t = useTranslate();
  const running = sessions.filter((session) => session.exited === undefined);
  if (running.length === 0) return null;
  const unfinished = running.filter((session) => unfinishedProgramStatus(session) !== null);
  const rest = running.filter((session) => unfinishedProgramStatus(session) === null);
  return <SessionNamesList sessions={[...unfinished, ...rest]} label={t("terminal.endingSessions")} />;
}

// EngineEndingSessionsList lists the running sessions of the engine behind api,
// read when the confirmation opens. While they load, or when they cannot be
// read (a run target whose Vault is locked), the confirmation's own words stand
// alone.
export function EngineEndingSessionsList({ api }: { api: Pick<TerminalSessionsApi, "terminalSessions"> }) {
  const listed = useLoad(useCallback(() => api.terminalSessions(), [api]));
  if (listed.state !== "loaded") return null;
  return <EndingSessionsList sessions={listed.value.sessions} />;
}
