import { paneSessionIds, removePanes, type PaneEdge, type SplitViewNode, type SplitViewState } from "./layout";

// SplitPlacement は、閉じたセッションが分割表示のどこにいたかである。groupNumber の分割の、閉じる直前の配置。
// 閉じたセッションを戻すとき、ほかのペインが閉じたときのままなら、この配置（ペインの大きさも）に戻す。
export type SplitPlacement = { groupNumber: number; view: SplitViewState };

// PaneNeighbour は、ペインの隣にあったペインと、そのペインから見てどちらの側にいたかである。配置が変わったあとに
// 戻すときは、隣にあったペインのその側へ置く。
export type PaneNeighbour = { sessionId: string; edge: PaneEdge };

// sameArrangement は、2つの配置が、ペインの大きさのほかは同じかを返す。閉じたあとにペインの大きさだけを
// 変えたときも、閉じる前の配置に戻してよいとみなす。
export function sameArrangement(left: SplitViewNode | null, right: SplitViewNode | null): boolean {
  if (left === null || right === null) return left === right;
  if ("sessionId" in left || "sessionId" in right) {
    return "sessionId" in left && "sessionId" in right && left.sessionId === right.sessionId;
  }
  return left.direction === right.direction && sameArrangement(left.first, right.first) && sameArrangement(left.second, right.second);
}

// arrangementWithout は、placement の配置から sessionId のペインを除いたもの、つまり閉じた直後の配置である。
export function arrangementWithout(placement: SplitPlacement, sessionId: string): SplitViewNode | null {
  return placement.view.root === null ? null : removePanes(placement.view.root, new Set([sessionId]));
}

// placementWithout は、placement の配置から sessionIds のペインを除いたものである。一緒に閉じたセッションを順に
// 戻すとき、まだ戻していないペインを除いた配置にするために使う。
export function placementWithout(placement: SplitPlacement, sessionIds: ReadonlySet<string>): SplitPlacement {
  if (sessionIds.size === 0 || placement.view.root === null) return placement;
  return { ...placement, view: { ...placement.view, root: removePanes(placement.view.root, sessionIds) } };
}

// RestoreTogether は、一緒に戻すセッションのうち、閉じる前に同じ分割にいたものである。分割にいなかったものは
// placement が null の1つにまとめる。
export type RestoreTogether = { sessionIds: string[]; placement: SplitPlacement | null };

// restoresBySplit は、一緒に戻すセッションを、閉じる前にいた分割ごとにまとめる。同じ分割のものを1つずつ別に
// 戻すと、先に戻すほうが、まだ戻っていないペインごと分割を作り直すためである。
export function restoresBySplit(sessionIds: readonly string[], placementOf: (sessionId: string) => SplitPlacement | null): RestoreTogether[] {
  const restores: RestoreTogether[] = [];
  for (const sessionId of sessionIds) {
    const placement = placementOf(sessionId);
    const sameSplit = restores.find((restore) => restore.placement?.groupNumber === placement?.groupNumber);
    if (sameSplit === undefined) restores.push({ sessionIds: [sessionId], placement });
    else sameSplit.sessionIds.push(sessionId);
  }
  return restores;
}

// paneNeighbour は、root の中で sessionId のペインと2つに分けていた相手の側のうち、そのペインにいちばん近い
// ペインを返す。sessionId が無いか、ペインが1つだけなら null。
export function paneNeighbour(root: SplitViewNode | null, sessionId: string): PaneNeighbour | null {
  if (root === null || "sessionId" in root) return null;
  for (const [side, other] of [["first", "second"], ["second", "first"]] as const) {
    const branch = root[side];
    if ("sessionId" in branch && branch.sessionId === sessionId) {
      // 相手の側の、このペインに接する端のペイン。左（上）にいたなら相手の最初、右（下）にいたなら最後。
      const candidates = paneSessionIds(root[other]);
      const neighbour = side === "first" ? candidates[0] : candidates[candidates.length - 1];
      if (neighbour === undefined) return null;
      const before = side === "first";
      const edge: PaneEdge = root.direction === "horizontal" ? (before ? "left" : "right") : (before ? "top" : "bottom");
      return { sessionId: neighbour, edge };
    }
  }
  return paneNeighbour(root.first, sessionId) ?? paneNeighbour(root.second, sessionId);
}
