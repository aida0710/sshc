import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { screenTextArea } from "./metrics";
import { boxWithin, type TerminalFrame } from "./sessionOverviewMotion";

// SessionOverviewState は、セッションの全体表示の開き具合である。
// - closed: 出していない
// - open: 出している。shownKey は、開いたときにターミナルに出ていたセッション（activityRowKey）
// - leaving: 閉じる動きの途中。chosenKey は選んだセッションで、選ばずに閉じたときは null
// origin は、ターミナルの枠の位置と大きさと字の領域の比（measureOrigin）。分からなければ null。
export type SessionOverviewState =
  | { phase: "closed" }
  | { phase: "open"; shownKey: string | null; origin: TerminalFrame | null }
  | { phase: "leaving"; shownKey: string | null; origin: TerminalFrame | null; chosenKey: string | null };

export type SessionOverviewControls = {
  state: SessionOverviewState;
  open: () => void;
  // choose は、セッションを選ぶ。出ているものと違えば、閉じる動きを待たずにすぐ移る。動きはそのセッションの
  // ターミナルの上で進み、終わったときにはもう出ている。
  choose: (key: string) => void;
  close: () => void;
  // finish は、閉じる動きが終わったことを知らせる。
  finish: () => void;
  measureOrigin: () => TerminalFrame | null;
};

// useSessionOverview は、セッションの全体表示を開く・選ぶ・閉じるの移り変わりを持つ。
//
// 開いているあいだに、ほかの所（サイドバー、通知）でセッションが替わったとき、画面がターミナルでなくなったとき、
// 全体表示の無い組み方（横向き）になったときは、動かさずにすぐ閉じる。全体表示が指すものが変わったためである。
export function useSessionOverview({ shownKey, available, frame, origin, onShow }: {
  // shownKey は、いまターミナルに出ているセッション。
  shownKey: string | null;
  // available は、全体表示を出せるか（スマホの縦の組み方で、ターミナルの画面が出ている）。
  available: boolean;
  // frame は、全体表示を重ねる枠（ターミナルの画面）。origin は、出ているセッションのターミナルの枠。
  frame: RefObject<HTMLElement | null>;
  origin: RefObject<HTMLElement | null>;
  onShow: (key: string) => void;
}): SessionOverviewControls {
  const [state, setState] = useState<SessionOverviewState>({ phase: "closed" });
  const measureOrigin = useCallback((): TerminalFrame | null => {
    const terminal = origin.current;
    const overlaid = frame.current;
    if (terminal === null || overlaid === null || terminal.offsetWidth === 0) return null;
    return { ...boxWithin(terminal.getBoundingClientRect(), overlaid.getBoundingClientRect()), text: screenTextArea(terminal) };
  }, [frame, origin]);
  const open = useCallback(() => setState({ phase: "open", shownKey, origin: measureOrigin() }), [measureOrigin, shownKey]);
  const choose = useCallback((key: string) => {
    if (state.phase !== "open") return;
    setState({ ...state, phase: "leaving", chosenKey: key });
    if (key !== state.shownKey) onShow(key);
  }, [onShow, state]);
  const close = useCallback(() => {
    setState((current) => current.phase === "open" ? { ...current, phase: "leaving", chosenKey: null } : current);
  }, []);
  const finish = useCallback(() => setState({ phase: "closed" }), []);

  const replacedElsewhere = state.phase === "open" && state.shownKey !== shownKey;
  const lost = state.phase !== "closed" && !available;
  useEffect(() => {
    if (replacedElsewhere || lost) setState({ phase: "closed" });
  }, [lost, replacedElsewhere]);
  useFollowOrigin({
    following: state.phase === "open", origin, measureOrigin,
    onMeasured: (measured) => setState((current) => current.phase === "open" ? { ...current, origin: measured } : current),
  });
  return { state, open, choose, close, finish, measureOrigin };
}

// useFollowOrigin は、開いているあいだにターミナルの枠の大きさが変わったら（開いた直後にキーボードが閉じた、など）、
// 測り直す。タイルの縮小画面の縦横の比を、枠に合わせ続けるためである。
function useFollowOrigin({ following, origin, measureOrigin, onMeasured }: {
  following: boolean;
  origin: RefObject<HTMLElement | null>;
  measureOrigin: () => TerminalFrame | null;
  onMeasured: (origin: TerminalFrame | null) => void;
}) {
  const measured = useRef(onMeasured);
  measured.current = onMeasured;
  useEffect(() => {
    const terminal = origin.current;
    if (!following || terminal === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => measured.current(measureOrigin()));
    observer.observe(terminal);
    return () => observer.disconnect();
  }, [following, measureOrigin, origin]);
}
