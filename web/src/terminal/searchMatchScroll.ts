import type { Terminal } from "@xterm/xterm";
import { measureCells, type CellMetrics } from "./metrics";

// MatchOnScreen は、検索の今の一致と、画面に出ている行の位置である。行は、スクロールバックの先頭から数える。
export type MatchOnScreen = {
  firstLine: number;
  lastLine: number;
  // topLine は、画面のいちばん上に出ている行である。
  topLine: number;
  rows: number;
  // coveredRows は、画面の上の端から数えて、検索の帯に隠れている行の数である。
  coveredRows: number;
};

// topLineClearOfBar は、一致が検索の帯より下に出るように、画面のいちばん上に出す行を決める。隠れていなければ、今の行の
// ままにする。帯より下に一致が収まらない低い画面では、一致の最後の行を画面の下の端に置く。
export function topLineClearOfBar({ firstLine, lastLine, topLine, rows, coveredRows }: MatchOnScreen): number {
  const hiddenRows = topLine + coveredRows - firstLine;
  const rowsBelowMatch = topLine + rows - 1 - lastLine;
  return Math.max(0, topLine - Math.max(0, Math.min(hiddenRows, rowsBelowMatch)));
}

// scrollMatchClearOfBar は、検索が選んだ一致が検索の帯 bar の下に隠れていれば、帯より下に見えるまで上へスクロールする。
// topLineBefore は、検索のアドオンに探させる前に、画面のいちばん上に出ていた行である。
export function scrollMatchClearOfBar(view: Terminal, bar: HTMLElement, topLineBefore: number): void {
  const match = view.getSelectionPosition();
  const cells = measureCells(view);
  if (match === undefined || cells === null) return;
  const topLine = topLineShowing(view, match.start.y, topLineBefore);
  const target = topLineClearOfBar({
    firstLine: match.start.y,
    lastLine: match.end.y,
    topLine,
    rows: view.rows,
    coveredRows: rowsUnderBar(bar.getBoundingClientRect(), cells, matchSpan(match, view.cols, cells.rect)),
  });
  if (target !== topLine) view.scrollToLine(target);
}

// topLineShowing は、アドオンのスクロールが済んだあとに、画面のいちばん上に出る行である。アドオンは、画面の外の一致を
// 真ん中へ動かす。滑らかなスクロールの設定では、その動きが終わるまで viewportY が変わらないので、行き先を求める。
function topLineShowing(view: Terminal, matchLine: number, topLineBefore: number): number {
  if (matchLine >= topLineBefore && matchLine < topLineBefore + view.rows) return topLineBefore;
  return Math.max(0, Math.min(view.buffer.active.baseY, matchLine - Math.floor(view.rows / 2)));
}

type Span = { left: number; right: number };

// matchSpan は、一致の左右の端の位置（px）である。行を折り返して続く一致は、行の端から端までとみなす。
function matchSpan(match: { start: { x: number; y: number }; end: { x: number; y: number } }, cols: number, screen: DOMRect): Span {
  if (match.start.y !== match.end.y) return { left: screen.left, right: screen.right };
  const cellWidth = screen.width / cols;
  return { left: screen.left + match.start.x * cellWidth, right: screen.left + match.end.x * cellWidth };
}

// rowsUnderBar は、帯が一致の上に掛かる列で、画面の上から何行を隠しているかである。広いペインでは帯が右に寄り、
// 左にある一致は隠れない。
function rowsUnderBar(bar: DOMRect, { rect, cellHeight }: CellMetrics, match: Span): number {
  if (match.right <= bar.left || match.left >= bar.right) return 0;
  return Math.max(0, Math.ceil((bar.bottom - rect.top) / cellHeight));
}
