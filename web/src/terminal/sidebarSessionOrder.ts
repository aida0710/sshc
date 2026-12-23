import type { Translate } from "../i18n/context";
import { activityRowKey, activitySessions, groupSessionsByActivity, type RunTargetActivitySource } from "./sessionActivity";
import type { SessionListGrouping } from "./sessionListGrouping";
import type { SessionOnRunTarget } from "./useShowSessionOnRunTarget";
import { groupSessionsByWorkspace } from "./workspaceGrouping";

// SidebarSession は、サイドバーの並びの中のセッション1つである。listed は、その行が出ているか。たたんだ
// ワークスペースと隠したワークスペースのセッションは、行が出ていなくても、並びの中の場所を持つ。
export type SidebarSession = SessionOnRunTarget & { listed: boolean };

// sidebarSessionOrder は、セッションをサイドバーに出る順に並べる。sources の先頭が、画面の選んでいる sshc エンジン
// である。ワークスペースごとの並びはそのエンジンのものだけを、状態ごとの並びは全部のエンジンのものを出す。
export function sidebarSessionOrder({ grouping, sources, showHidden, collapsed, t }: {
  grouping: SessionListGrouping;
  sources: readonly RunTargetActivitySource[];
  showHidden: boolean;
  collapsed: ReadonlySet<string>;
  t: Translate;
}): SidebarSession[] {
  if (grouping === "status") {
    const listedRows = new Set(activitySessions({ sources, showHidden, t }).map(activityRowKey));
    return groupSessionsByActivity(activitySessions({ sources, showHidden: true, t })).flatMap(({ entries }) =>
      entries.map((entry) => ({ runTarget: entry.runTarget, sessionId: entry.session.id, listed: listedRows.has(activityRowKey(entry)) })));
  }
  const selected = sources[0];
  if (selected === undefined) return [];
  return groupSessionsByWorkspace(selected.workspaces, selected.sessions, true).flatMap(({ workspace, sessions }) => {
    const listed = (showHidden || !workspace.hidden) && !collapsed.has(workspace.id);
    return sessions.map((session) => ({ runTarget: selected.runTarget, sessionId: session.id, listed }));
  });
}

// listedNeighbour は、current から見て、サイドバーの1つ下（below）か上（above）に出ている行のセッションである。
// 端の行では、その先が無いので undefined。current が無い、または並びに無いときは、下へは先頭の行、上へは最後の行。
export function listedNeighbour(order: readonly SidebarSession[], current: SessionOnRunTarget | null, side: "above" | "below"): SidebarSession | undefined {
  const at = current === null ? -1 : order.findIndex((entry) => entry.runTarget === current.runTarget && entry.sessionId === current.sessionId);
  if (side === "below") return order.slice(at + 1).find((entry) => entry.listed);
  return (at < 0 ? order : order.slice(0, at)).filter((entry) => entry.listed).at(-1);
}
