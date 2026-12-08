import { useCallback, useEffect, useMemo, useRef, useState } from "react";

// ポインターを置いてからカードを出すまでの待ち。行の名前などに付けた title のツールチップを、ブラウザがおよそ
// この待ちで出すので、それに合わせる。通り過ぎただけの行には出さない。
export const hoverCardOpenDelayMs = 500;
// 行を離れてからカードを閉じるまでの待ち。行からカードへポインターを動かすあいだと、隣の行へ移るあいだの
// 2px のすき間を渡るあいだ、カードを残す。
export const hoverCardCloseDelayMs = 250;

// HoverCardTarget は、カードを出す行1つである。key は行を見分ける名前、anchor はカードを横に置く要素。
export type HoverCardTarget = { key: string; anchor: HTMLElement };

// useHoverCard は、行にポインターを置く・キーボードでフォーカスすると、少し待ってから出るカードの開け閉めを
// 決める。どの行のカードを出すかだけを持ち、カードの中身と位置は使う側が決める。
//
// - 行に置いて待つと出る。出ているあいだに別の行へ移ると、待たずにその行のカードに替える。
// - 行の中のボタン（［…］や［×］）に乗るとすぐ閉じる。ボタンにはボタンの名前のツールチップが出るためである。
//   閉じたあとは、別の行へ移っても、すぐには出さずにまた待つ。
// - 行を押す・つかむ、Esc を押すと閉じ、ポインターがその行を離れるまで出し直さない。
// - 行かカードを離れると、少し待って閉じる。そのあいだにカードへ入れば残す。
export function useHoverCard() {
  const [shown, setShown] = useState<HoverCardTarget | null>(null);
  const shownRef = useRef<HoverCardTarget | null>(null);
  const pending = useRef<{ key: string; timer: number } | null>(null);
  // waiting は、待っている行（pending）の key である。中身を先に読み始められるよう、画面にも知らせる。
  const [waiting, setWaiting] = useState<string | null>(null);
  const closing = useRef<number | null>(null);
  // held は、押したか Esc で閉じた行である。ポインターが離れるまで、その行には出さない。
  const held = useRef<string | null>(null);

  const show = useCallback((target: HoverCardTarget | null) => {
    shownRef.current = target;
    setShown(target);
  }, []);
  const cancelOpening = useCallback(() => {
    if (pending.current === null) return;
    window.clearTimeout(pending.current.timer);
    pending.current = null;
    setWaiting(null);
  }, []);
  const cancelClosing = useCallback(() => {
    if (closing.current === null) return;
    window.clearTimeout(closing.current);
    closing.current = null;
  }, []);
  const closeNow = useCallback(() => {
    cancelOpening();
    cancelClosing();
    show(null);
  }, [cancelClosing, cancelOpening, show]);

  // point は、ポインターかキーボードのフォーカスが行に来たときに呼ぶ。
  const point = useCallback((target: HoverCardTarget) => {
    if (held.current === target.key) return;
    cancelClosing();
    const current = shownRef.current;
    if (current?.key === target.key) return;
    if (current !== null) {
      cancelOpening();
      show(target);
      return;
    }
    if (pending.current?.key === target.key) return;
    cancelOpening();
    setWaiting(target.key);
    pending.current = {
      key: target.key,
      timer: window.setTimeout(() => {
        pending.current = null;
        setWaiting(null);
        show(target);
      }, hoverCardOpenDelayMs),
    };
  }, [cancelClosing, cancelOpening, show]);

  // quiet は、ポインターが行の中のボタンに乗ったときに呼ぶ。
  const quiet = closeNow;

  // leave は、ポインターが行かカードを離れたとき、行からフォーカスが外れたときに呼ぶ。
  const leave = useCallback(() => {
    cancelOpening();
    held.current = null;
    if (shownRef.current === null || closing.current !== null) return;
    closing.current = window.setTimeout(() => {
      closing.current = null;
      show(null);
    }, hoverCardCloseDelayMs);
  }, [cancelOpening, show]);

  // keep は、ポインターがカードに入ったときに呼ぶ。
  const keep = cancelClosing;

  // hold は、行を押したとき、つかんだときに呼ぶ。
  const hold = useCallback((key: string) => {
    held.current = key;
    closeNow();
  }, [closeNow]);

  const dismiss = useCallback(() => {
    const current = shownRef.current;
    if (current === null) return;
    held.current = current.key;
    closeNow();
  }, [closeNow]);

  useEffect(() => () => {
    cancelOpening();
    cancelClosing();
  }, [cancelClosing, cancelOpening]);

  // 行は、開け閉めの関数を context から受け取る。出すカードが替わったときだけ、行を描き直させる。
  // aimed は、出しているか、出そうと待っている行の key である。
  const aimed = shown?.key ?? waiting;
  return useMemo(
    () => ({ shown, aimed, point, quiet, leave, keep, hold, dismiss, close: closeNow }),
    [aimed, closeNow, dismiss, hold, keep, leave, point, quiet, shown],
  );
}

export type HoverCardControls = ReturnType<typeof useHoverCard>;
