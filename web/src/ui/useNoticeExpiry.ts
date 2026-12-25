import { useEffect, useRef } from "react";
import { usePageVisible } from "./usePageVisible";

// useNoticeExpiry は、浮かべた知らせを visibleMs だけ出してから onExpire を呼び、消すのは呼び手に任せる。visibleMs が
// null なら、いつまでも呼ばない。返す counting は、時計が動いているか（残り時間の帯を動かすか）である。
//
// held（載せている、触れている）のあいだと、ページが裏に回っているあいだは時計を止め、動かし直すときに最初から数える。
// 読んでいる途中や、見ていないあいだに消えないようにするためである。
//
// countsWhileHeld なら、止めているあいだも残り時間が減る。取り消せる時間のように、終わる時刻が決まっているものに使う。
// 載せているあいだは消さず、離したときに時間が過ぎていれば、すぐ消す。
export function useNoticeExpiry({ visibleMs, countsWhileHeld, held, turn, onExpire }: {
  visibleMs: number | null;
  countsWhileHeld: boolean;
  held: boolean;
  // turn は、知らせの中身が替わると替わる値である。替わると、最初から数える。
  turn: number | string;
  onExpire: () => void;
}): { counting: boolean } {
  const stopped = !usePageVisible() || held;
  // 呼び手は描くたびに新しい関数を渡してよい。関数が替わっただけで数え直さないよう、最後に渡されたものを呼ぶ。
  const expire = useRef(onExpire);
  expire.current = onExpire;
  const shown = useRef({ turn, at: Date.now() });
  if (shown.current.turn !== turn) shown.current = { turn, at: Date.now() };
  useEffect(() => {
    if (visibleMs === null || stopped) return;
    const passedMs = countsWhileHeld ? Date.now() - shown.current.at : 0;
    const timer = window.setTimeout(() => expire.current(), Math.max(0, visibleMs - passedMs));
    return () => window.clearTimeout(timer);
  }, [countsWhileHeld, stopped, turn, visibleMs]);
  return { counting: countsWhileHeld || !stopped };
}
