import type { ReactNode } from "react";
import type { RemoteEngineAction, RemoteEngineStatus } from "../api/remoteEngines";
import { useTranslate, type Translate } from "../i18n/context";
import { EngineStopSessionsList } from "../terminal/EndingSessionsList";
import { useEngineStopSessions, type EngineSessionsApi, type EngineStopSessions } from "../terminal/useEngineStopSessions";
import { PanelState } from "../ui/PanelState";

type EngineActionEffectsProps = {
  action: RemoteEngineAction;
  alias: string;
  status: RemoteEngineStatus | null;
  // api は、alias のエンジンのセッションを読む。
  api: EngineSessionsApi;
  // children は、文とセッションの一覧のあいだに出す。
  children: ReactNode;
};

// EngineActionEffects は、リモートセッションのエンジンへの操作で終わるものを、確認の中で言う。更新は、エンジンを起動し
// 直す。
export function EngineActionEffects({ action, alias, status, api, children }: EngineActionEffectsProps) {
  const t = useTranslate();
  const restarts = action !== "stop";
  const sessions = useEngineStopSessions(api, restarts);
  const sentences = [
    sessionsSentence(t, { alias, running: status?.sessions ?? null, sessions, restarts }),
    restarts && (status === null || (status.vault && !status.passwordless)) ? t("engineInfo.locksVault") : null,
  ].filter((sentence) => sentence !== null);
  return (
    <>
      {sentences.length === 0 ? null : <p className="text-sm text-ink-muted">{sentences.join(" ")}</p>}
      {sessions === "loading" && restarts && status?.sessions !== 0 ? <PanelState layout="line" tone="loading" title={t("busy.checking")} /> : null}
      {children}
      <EngineStopSessionsList sessions={sessions} />
    </>
  );
}

type SessionsFate = {
  alias: string;
  // running は、エンジンの状態が言う、動いているセッションの数である。null は分からない。
  running: number | null;
  sessions: EngineStopSessions | "loading" | "unknown";
  restarts: boolean;
};

// sessionsSentence は、終わるセッションの数を言う。null は、まだ言えないか、残るシェルの行だけで足りることを表す。
function sessionsSentence(t: Translate, { alias, running, sessions, restarts }: SessionsFate): string | null {
  if (running === 0) return t("engineInfo.noSessions", { alias });
  // 起動し直しても残るシェルがあるかを読むまでは、すべて終わるとは言わない。
  if (sessions === "loading" && restarts) return null;
  if (sessions === "loading" || sessions === "unknown") {
    return running === null ? t("engineInfo.stopsSessionsUnknown") : t("engineInfo.stopsSessions", { alias, count: String(running) });
  }
  const count = String(sessions.ending.length);
  if (sessions.stayingShells > 0) return sessions.ending.length === 0 ? null : t("engineInfo.stopsSomeSessions", { alias, count });
  return sessions.ending.length === 0 ? t("engineInfo.noSessions", { alias }) : t("engineInfo.stopsSessions", { alias, count });
}
