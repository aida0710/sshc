import type { Translate } from "../i18n/context";
import { activitySessions, groupSessionsByActivity, type RunTargetActivitySource } from "./sessionActivity";
import type { SessionOnRunTarget } from "./useShowSessionOnRunTarget";

// nextWaitingSession は、対応待ち（プログラムがユーザーを待っている）のセッションのうち、current の次のものである。
// 順は、サイドバーの状態ごとの並びの「対応待ち」と同じで、どの並びを出しているときも変わらない。いちばん下の次は
// いちばん上へ回る。答えたセッションは並びから抜けるので、回らないと、残りの対応待ちに届かないことがある。current が
// 対応待ちでないときは、いちばん上。ほかに対応待ちが無ければ null。
export function nextWaitingSession({ sources, current, showHidden, t }: {
  sources: readonly RunTargetActivitySource[];
  current: SessionOnRunTarget | null;
  showHidden: boolean;
  t: Translate;
}): SessionOnRunTarget | null {
  const waiting = groupSessionsByActivity(activitySessions({ sources, showHidden, t })).find(({ group }) => group === "blocked")?.entries ?? [];
  const at = waiting.findIndex((entry) => entry.runTarget === current?.runTarget && entry.session.id === current.sessionId);
  const next = waiting[(at + 1) % waiting.length];
  return next === undefined || (at >= 0 && waiting.length === 1) ? null : { runTarget: next.runTarget, sessionId: next.session.id };
}
