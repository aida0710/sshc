import type { TerminalSession } from "../api/terminalSessions";
import { useTranslate } from "../i18n/context";
import { unfinishedProgramStatus } from "./programStatus";
import { SessionNamesList } from "./SessionNamesList";
import { useEngineStopSessions, type EngineSessionsApi } from "./useEngineStopSessions";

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

// EngineStopSessionsList は、エンジンが止まると終わるセッションと、起動し直しても残るシェルの数を並べる。読んでいる
// あいだと、読めないときは、確認の文だけになるよう何も出さない。
export function EngineStopSessionsList({ sessions }: { sessions: ReturnType<typeof useEngineStopSessions> }) {
  const t = useTranslate();
  if (sessions === "loading" || sessions === "unknown") return null;
  return (
    <>
      <EndingSessionsList sessions={sessions.ending} />
      {sessions.stayingShells === 0 ? null : <p className="text-sm text-ink-muted">{t("terminal.stayingShells", { count: String(sessions.stayingShells) })}</p>}
    </>
  );
}

// EngineRestartSessionsList は、api のエンジンが起動し直すときのセッションの行方を、確認を開いたときに読んで並べる。
export function EngineRestartSessionsList({ api }: { api: EngineSessionsApi }) {
  return <EngineStopSessionsList sessions={useEngineStopSessions(api, true)} />;
}
