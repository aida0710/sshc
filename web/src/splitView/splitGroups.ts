import { emptySplitView, paneSessionIds, reduceSplitView, type SplitViewAction, type SplitViewState } from "./layout";
import { arrangementWithout, paneNeighbour, placementWithout, sameArrangement, type SplitPlacement } from "./splitPlacement";

// Eight arrangements keep the sidebar manageable without limiting live sessions.
export const maximumSplitGroups = 8;

export type SplitGroup = { number: number; view: SplitViewState };
export type SplitGroupsState = {
  groups: SplitGroup[];
  activeGroupNumber: number | null;
  nextGroupNumber: number;
  single: SplitViewState;
};
export type SplitGroupsAction = SplitViewAction
  | { type: "select-group"; number: number }
  | { type: "dissolve-group"; number: number }
  // restore は、閉じたセッションを戻したときに、閉じる前にいた分割（placement。分割にいなければ null）へ戻して選ぶ。
  // 同じ分割から一緒に閉じたもの（「すべて閉じる」）は、sessionIds にまとめて渡す。
  | { type: "restore"; sessionIds: readonly string[]; placement: SplitPlacement | null };

export const emptySplitGroups: SplitGroupsState = {
  groups: [], activeGroupNumber: null, nextGroupNumber: 1, single: emptySplitView,
};

export function activeSplitView(state: SplitGroupsState): SplitViewState {
  return state.groups.find((group) => group.number === state.activeGroupNumber)?.view ?? state.single;
}

function singleSession(view: SplitViewState): SplitViewState {
  return reduceSplitView(emptySplitView, { type: "select", sessionId: view.activeSessionId });
}

function hasSplitPanes(view: SplitViewState): boolean {
  return view.root !== null && !("sessionId" in view.root);
}

function updateActiveView(state: SplitGroupsState, view: SplitViewState): SplitGroupsState {
  if (view === activeSplitView(state)) return state;
  if (state.activeGroupNumber === null) return { ...state, single: view };
  if (!hasSplitPanes(view)) {
    return { ...state, groups: state.groups.filter((group) => group.number !== state.activeGroupNumber), activeGroupNumber: null, single: view };
  }
  return { ...state, groups: state.groups.map((group) => group.number === state.activeGroupNumber ? { ...group, view } : group) };
}

function splitIntoGroup(state: SplitGroupsState, action: Extract<SplitViewAction, { type: "split" }>): SplitGroupsState {
  const view = activeSplitView(state);
  const nextView = reduceSplitView(view, action);
  if (view === nextView) return state;
  // Transfer membership atomically: a refused split must leave every group intact.
  const groups = state.groups.flatMap((group) => {
    if (group.number === state.activeGroupNumber) return [{ ...group, view: nextView }];
    const remaining = reduceSplitView(group.view, { type: "close", sessionId: action.sourceSessionId });
    return hasSplitPanes(remaining) ? [{ ...group, view: remaining }] : [];
  });
  if (state.activeGroupNumber !== null) return { ...state, groups };
  if (groups.length >= maximumSplitGroups) return state;
  // Never reuse numbers: names and sidebar badges remain stable after dissolution.
  const number = state.nextGroupNumber;
  return { ...state, groups: [...groups, { number, view: nextView }], activeGroupNumber: number, nextGroupNumber: number + 1, single: emptySplitView };
}

function pruneGroups(state: SplitGroupsState, action: Extract<SplitViewAction, { type: "prune" }>): SplitGroupsState {
  let next = state;
  for (const group of state.groups) {
    const view = reduceSplitView(group.view, action);
    if (view === group.view) continue;
    if (group.number === state.activeGroupNumber) {
      next = updateActiveView(next, view);
      continue;
    }
    const groups = next.groups.flatMap((candidate) => {
      if (candidate.number !== group.number) return [candidate];
      return hasSplitPanes(view) ? [{ ...candidate, view }] : [];
    });
    next = { ...next, groups };
  }
  return next;
}

// splitPlacementOf は、sessionId のペインがいる分割と、その今の配置である。分割にいなければ null。
export function splitPlacementOf(groups: readonly SplitGroup[], sessionId: string): SplitPlacement | null {
  const group = groups.find((candidate) => paneSessionIds(candidate.view.root).includes(sessionId));
  return group === undefined ? null : { groupNumber: group.number, view: group.view };
}

// placeAsBefore は、閉じたあとほかのペインが変わっていなければ、閉じる前の配置そのままに戻す。分割が1つのペインに
// なって解けていたら、同じ番号の分割として作り直す（番号は使い回さないので、ほかの分割の番号とは重ならない）。
// 戻せなければ null。
function placeAsBefore(state: SplitGroupsState, sessionId: string, placement: SplitPlacement): SplitGroupsState | null {
  const afterClose = arrangementWithout(placement, sessionId);
  const group = state.groups.find((candidate) => candidate.number === placement.groupNumber);
  const view: SplitViewState = { ...placement.view, activeSessionId: sessionId, focusMode: false, focusRevision: activeSplitView(state).focusRevision + 1 };
  if (group !== undefined) {
    if (!sameArrangement(group.view.root, afterClose)) return null;
    return { ...state, groups: state.groups.map((candidate) => candidate === group ? { ...candidate, view } : candidate), activeGroupNumber: group.number };
  }
  // 解けた分割に残っていたペインが、ほかの分割に入っていなければ作り直す。
  const others = paneSessionIds(afterClose);
  if (others.length !== 1 || state.groups.some((candidate) => paneSessionIds(candidate.view.root).includes(others[0]!))) return null;
  if (state.groups.length >= maximumSplitGroups) return null;
  const groups = [...state.groups, { number: placement.groupNumber, view }].sort((left, right) => left.number - right.number);
  const single = paneSessionIds(state.single.root).includes(others[0]!) ? emptySplitView : state.single;
  return { ...state, groups, activeGroupNumber: placement.groupNumber, single };
}

// restoreSession は、戻したセッションを、閉じる前の分割へ戻して選ぶ。ほかのペインが変わっていれば、隣にいたペインの
// 同じ側に置く。隣のペインも無いか、置く余地が無ければ、分割の外で選ぶ。
function restoreSession(state: SplitGroupsState, sessionId: string, placement: SplitPlacement | null): SplitGroupsState {
  const selectAlone = () => reduceSplitGroups(state, { type: "select", sessionId });
  if (placement === null) return selectAlone();
  const asBefore = placeAsBefore(state, sessionId, placement);
  if (asBefore !== null) return asBefore;
  const neighbour = paneNeighbour(placement.view.root, sessionId);
  if (neighbour === null) return selectAlone();
  const besideNeighbour = reduceSplitGroups(reduceSplitGroups(state, { type: "select", sessionId: neighbour.sessionId }),
    { type: "split", sourceSessionId: sessionId, targetSessionId: neighbour.sessionId, edge: neighbour.edge });
  return paneSessionIds(activeSplitView(besideNeighbour).root).includes(sessionId) ? besideNeighbour : selectAlone();
}

// restoreTogether は、同じ分割から一緒に閉じたセッションを順に戻す。まだ戻していないペインを配置から除いて
// 1つずつ戻すので、途中で作り直す分割に、まだ戻っていないペインが入らない。最後の1つで閉じる前の配置（ペインの
// 大きさも）になる。閉じる前に選んでいたペインも戻したなら、それを選ぶ。
function restoreTogether(state: SplitGroupsState, sessionIds: readonly string[], placement: SplitPlacement | null): SplitGroupsState {
  let next = state;
  sessionIds.forEach((sessionId, index) => {
    const notYetRestored = new Set(sessionIds.slice(index + 1));
    next = restoreSession(next, sessionId, placement === null ? null : placementWithout(placement, notYetRestored));
  });
  const chosen = placement?.view.activeSessionId;
  if (sessionIds.length < 2 || chosen === null || chosen === undefined || !sessionIds.includes(chosen)) return next;
  return reduceSplitGroups(next, { type: "select", sessionId: chosen });
}

export function reduceSplitGroups(state: SplitGroupsState, action: SplitGroupsAction): SplitGroupsState {
  switch (action.type) {
    case "select": {
      const group = state.groups.find((candidate) => paneSessionIds(candidate.view.root).includes(action.sessionId ?? ""));
      const number = group?.number ?? null;
      const next = number === state.activeGroupNumber ? state : { ...state, activeGroupNumber: number };
      return updateActiveView(next, reduceSplitView(group?.view ?? state.single, action));
    }
    case "select-group": {
      const group = state.groups.find((candidate) => candidate.number === action.number);
      if (group === undefined) return state;
      return updateActiveView({ ...state, activeGroupNumber: group.number }, reduceSplitView(group.view, { type: "select", sessionId: group.view.activeSessionId }));
    }
    case "dissolve-group": {
      if (!state.groups.some((group) => group.number === action.number)) return state;
      const active = state.activeGroupNumber === action.number;
      return { ...state, groups: state.groups.filter((group) => group.number !== action.number), activeGroupNumber: active ? null : state.activeGroupNumber, single: active ? singleSession(activeSplitView(state)) : state.single };
    }
    case "split": return splitIntoGroup(state, action);
    case "prune": return pruneGroups(state, action);
    case "restore": return restoreTogether(state, action.sessionIds, action.placement);
    default: return updateActiveView(state, reduceSplitView(activeSplitView(state), action));
  }
}
