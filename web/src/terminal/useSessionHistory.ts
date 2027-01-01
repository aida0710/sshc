import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  emptySessionHistory,
  historyStep,
  samePlace,
  withIndex,
  withVisit,
  type HistoryDirection,
  type SessionHistory,
  type SessionPlace,
} from "./sessionHistory";
import type { ShowSessionOnRunTarget } from "./useShowSessionOnRunTarget";

// SessionHistoryArrival は、戻る・進むで着いたセッションである。serial は着くたびに増えるので、同じセッションへ
// もう一度着いたときも、サイドバーはその行をもう一度見える位置へ送る。
export type SessionHistoryArrival = SessionPlace & { serial: number };

export type SessionHistoryState = {
  canGoBack: boolean;
  canGoForward: boolean;
  go: (direction: HistoryDirection) => void;
  arrival: SessionHistoryArrival | null;
};

// 戻る・進むで移る途中の、行き先である。index は履歴の中の位置。
type Transit = { index: number; place: SessionPlace };

function placeKey(place: SessionPlace): string {
  return JSON.stringify([place.runTarget, place.sessionId]);
}

// useSessionHistory は、見ていたセッションの履歴を持ち、前に見ていたセッションへ戻る・進む。ワークスペースと
// リモートセッションをまたぎ、閉じたセッションは飛ばす。履歴はこのタブのメモリだけに置き、保存も同期もしない
// （エンジンごとに最後に開いていたセッションを覚えるのと同じ）。ブラウザの履歴（Android の「戻る」）には足さない。
//
// 履歴に足すのは、ターミナルの画面を出していて、エンジンが一覧を答えたあとに見ていたセッションである。
// 戻る・進むで移る途中と、エンジンを替えて開くのを待つあいだ（jumping）に出るセッションは足さない。
export function useSessionHistory({ current, recording, jumping, isGone, show }: {
  // current は、今見ているセッション。sessionId の null は、まだ何も出していない。
  current: { runTarget: string | null; sessionId: string | null };
  // recording は、今見ているセッションを履歴に足してよいか（ターミナルの画面を出していて、一覧を読み終えた）。
  recording: boolean;
  // jumping は、エンジンを替えてセッションを開くのを待っているか（useShowSessionOnRunTarget）。
  jumping: boolean;
  // isGone は、閉じたと分かっているセッションか。読んでいないエンジンのセッションは false にし、移ってから確かめる。
  isGone: (place: SessionPlace) => boolean;
  show: ShowSessionOnRunTarget;
}): SessionHistoryState {
  const [history, setHistory] = useState<SessionHistory>(emptySessionHistory);
  // 戻る・進むは、描画を待たずに続けて動く（閉じたセッションを飛ばして次へ）ので、今の履歴はこちらから読む。
  const historyRef = useRef(history);
  const commit = useCallback((next: SessionHistory) => {
    historyRef.current = next;
    setHistory(next);
  }, []);
  const transit = useRef<Transit | null>(null);
  // 移ってから閉じていたと分かったセッション。セッションの識別子は使い回されないので、忘れなくてよい。
  const goneOnArrival = useRef(new Set<string>());
  const knownGone = useCallback(
    (place: SessionPlace) => goneOnArrival.current.has(placeKey(place)) || isGone(place),
    [isGone],
  );
  const knownGoneRef = useRef(knownGone);
  knownGoneRef.current = knownGone;
  const [arrival, setArrival] = useState<SessionHistoryArrival | null>(null);
  const arrive = useCallback((moving: Transit) => {
    transit.current = null;
    commit(withIndex(historyRef.current, moving.index));
    setArrival((previous) => ({ ...moving.place, serial: (previous?.serial ?? 0) + 1 }));
  }, [commit]);

  const { runTarget, sessionId } = current;
  useEffect(() => {
    if (!recording || sessionId === null || jumping) return;
    const place = { runTarget, sessionId };
    const moving = transit.current;
    if (moving !== null && samePlace(place, moving.place)) {
      arrive(moving);
      return;
    }
    // 着く前にほかのセッションが出たら（移る先を開けなかった）、そこを新しく見たものとして足す。
    transit.current = null;
    commit(withVisit(historyRef.current, place, knownGoneRef.current));
  }, [runTarget, sessionId, recording, jumping, arrive, commit]);

  const currentRef = useRef(current);
  currentRef.current = current;
  const go = useCallback((direction: HistoryDirection) => {
    const step = historyStep(historyRef.current, direction, knownGoneRef.current);
    if (step === null) return;
    const moving: Transit = step;
    const shown = currentRef.current;
    // 履歴の位置と、出ているセッションが食い違っているとき（ほかの画面にいるあいだに選び直された）は、移る先が
    // もう出ていることがある。出ているものは選び直しても変わらないので、ここで着いたことにする。
    const alreadyShown = shown.sessionId !== null && samePlace(step.place, { runTarget: shown.runTarget, sessionId: shown.sessionId });
    // 位置は着く前に動かす。ほかのエンジンの一覧を待つあいだに続けて押しても、その先へ移れるように。
    const indexBefore = historyRef.current.index;
    commit(withIndex(historyRef.current, step.index));
    transit.current = alreadyShown ? null : moving;
    const started = show(step.place, (outcome) => {
      if (transit.current !== moving) return;
      if (outcome === "gone") {
        goneOnArrival.current.add(placeKey(step.place));
        transit.current = null;
        goRef.current(direction);
        return;
      }
      // 一覧を断ったエンジンへは移ったので、位置はそのままにする。開けるようになったら、出たセッションを足す。
      if (outcome === "unlisted") transit.current = null;
    });
    // 下書きの破棄を確かめているときは、まだ移っていない。破棄してから開いたら、新しく見たものとして足す。
    if (!started) {
      transit.current = null;
      commit(withIndex(historyRef.current, indexBefore));
      return;
    }
    if (alreadyShown) arrive(moving);
  }, [arrive, commit, show]);
  const goRef = useRef(go);
  goRef.current = go;

  const canGoBack = historyStep(history, "back", knownGone) !== null;
  const canGoForward = historyStep(history, "forward", knownGone) !== null;
  // キーを待つ処理（useAppShortcuts）は、渡したものが変わると付け直すので、変わったときだけ作り直す。
  return useMemo(() => ({ canGoBack, canGoForward, go, arrival }), [canGoBack, canGoForward, go, arrival]);
}
