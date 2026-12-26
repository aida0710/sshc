import { useCallback } from "react";
import type { TerminalSession, TerminalSessionsApi } from "../api/terminalSessions";
import { useLoad } from "../ui/useLoad";

export type EngineSessionsApi = Pick<TerminalSessionsApi, "terminalSessions" | "terminalKeptShells">;

// EngineStopSessions は、エンジンが止まるときの、動いているセッションの行方である。stayingShells は、起動し直しても残る
// ローカルのシェルの数で、ending はそれを含まない。
export type EngineStopSessions = { ending: TerminalSession[]; stayingShells: number };

// useEngineStopSessions は、確認を開いたときに、api のエンジンのセッションを一度読む。restarts は、止めたままにせず
// 起動し直すことを表す。読んでいるあいだは "loading"、読めなければ（リモートセッションの Vault のロック中など）"unknown"。
export function useEngineStopSessions(api: EngineSessionsApi, restarts: boolean): EngineStopSessions | "loading" | "unknown" {
  const read = useLoad(useCallback(async () => {
    // 残るシェルが分からないときは、終わるものとして見せる。古いエンジンは、シェルを残さない。
    const readKept = (): Promise<string[]> => restarts ? api.terminalKeptShells().catch(() => []) : Promise.resolve([]);
    const [listed, kept] = await Promise.all([api.terminalSessions(), readKept()]);
    const running = listed.sessions.filter((session) => session.exited === undefined);
    const ending = running.filter((session) => !kept.includes(session.id));
    return { ending, stayingShells: running.length - ending.length };
  }, [api, restarts]));
  if (read.state === "loading") return "loading";
  return read.state === "loaded" ? read.value : "unknown";
}
