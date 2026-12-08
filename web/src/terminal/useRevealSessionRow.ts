import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { useReducedMotion } from "../theme/motionContext";

// SessionRowReveal は、一覧の見える位置へ送るセッションの行である。serial は頼むたびに増えるので、同じ
// セッションをもう一度頼んだときも送る。
export type SessionRowReveal = { sessionId: string; serial: number };

// sessionRowAttribute は、サイドバーのセッションの行（SessionList と SessionActivityRow の li）に付ける印で、
// 値はセッションの識別子である。
const sessionRowAttribute = "data-session-row";

// useRevealSessionRow は、頼まれたセッションの行を、サイドバーの一覧の見える位置へスクロールする。セッションの
// 履歴で戻る・進むで移ったとき、どこへ移ったかが分かるようにするため。行がたたんだワークスペースの中なら
// expandWorkspaceOf で開き、行が描かれてから送る。ほかのエンジンへ移ったときも、その一覧が描かれるまで待つ。
//
// 行は見えている端に寄せるだけ（block: "nearest"）で、もう見えていれば動かさない。上に貼り付く見出しの下に
// 隠れないのは、一覧のスクロールの領域の scroll-padding による（AppNavigation）。動きを減らす設定では、
// なめらかに送らずにすぐ移す。
export function useRevealSessionRow({ request, listRef, expandWorkspaceOf }: {
  request: SessionRowReveal | null;
  listRef: RefObject<HTMLElement | null>;
  // expandWorkspaceOf は、セッションを含むワークスペースがたたんであれば開く。
  expandWorkspaceOf: (sessionId: string) => void;
}) {
  const reducedMotion = useReducedMotion();
  const answered = useRef(request?.serial ?? 0);
  // waiting は、まだ描かれていないので送れていない行のセッションである。
  const waiting = useRef<string | null>(null);
  const revealWaitingRow = useCallback(() => {
    if (waiting.current === null) return;
    const rows = listRef.current?.querySelectorAll<HTMLElement>(`[${sessionRowAttribute}]`) ?? [];
    const row = [...rows].find((candidate) => candidate.getAttribute(sessionRowAttribute) === waiting.current);
    if (row === undefined) return;
    waiting.current = null;
    row.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: reducedMotion ? "auto" : "smooth" });
  }, [listRef, reducedMotion]);

  useEffect(() => {
    if (request === null || request.serial === answered.current) return;
    answered.current = request.serial;
    waiting.current = request.sessionId;
    expandWorkspaceOf(request.sessionId);
    revealWaitingRow();
  }, [request, expandWorkspaceOf, revealWaitingRow]);

  // ワークスペースを開いた描画や、移った先のエンジンの一覧を描いた描画で、待っている行を送る。
  useLayoutEffect(() => {
    revealWaitingRow();
  });
}
