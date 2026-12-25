import type { Terminal } from "@xterm/xterm";
import { measureCells } from "./metrics";
import type { BarEdge, SearchScreen } from "./searchBarPlace";

// searchBarInset は、帯と区画の端の間（px）である。
export const searchBarInset = 8;

// 下の端に1行の知らせ（TerminalOfflineNotice）が出ているときの、帯と区画の下の端の間（px）。知らせの下の間12と、いちばん高い
// スマホでの高さ50（44のボタンと余白と枠）に、帯との間を足す。
const insetOverOfflineNotice = 12 + 50 + searchBarInset;

// searchBarBottomInset は、帯を下の端に置くときの、区画の端からの間（px）である。offlineNotice は、1行の知らせが下の端に出ているか、
// card は、知らせのカードが出ているか。カードは高さがまちまちで大きいので、帯を下には置かず、null を返す。
export function searchBarBottomInset({ card, offlineNotice }: { card: boolean; offlineNotice: boolean }): number | null {
  if (card) return null;
  return offlineNotice ? insetOverOfflineNotice : searchBarInset;
}

// EdgeInsets は、帯を上と下の端に置くときの、区画の端からの間（px）である。
export type EdgeInsets = Record<BarEdge, number>;

// searchScreenOf は、検索のアドオンが選んだ一致と、帯 bar の大きさを画面から測る。一致が無いか、まだ描いていなければ null。
export function searchScreenOf(view: Terminal, bar: HTMLElement, insets: EdgeInsets): SearchScreen | null {
  const match = view.getSelectionPosition();
  const cells = measureCells(view);
  const region = bar.offsetParent?.getBoundingClientRect();
  if (match === undefined || cells === null || region === undefined) return null;
  const barBox = bar.getBoundingClientRect();
  const covers = matchIsUnderColumnsOf(barBox, match, { left: cells.rect.left, cellWidth: cells.rect.width / view.cols, right: cells.rect.right });
  const barReach = (edge: BarEdge) => covers ? insets[edge] + barBox.height : 0;
  return {
    match: { firstLine: match.start.y, lastLine: match.end.y },
    rows: view.rows,
    lastTopLine: view.buffer.active.baseY,
    hiddenRows: {
      top: rowsIn(region.top + barReach("top") - cells.rect.top, cells.cellHeight),
      bottom: rowsIn(cells.rect.bottom - region.bottom + barReach("bottom"), cells.cellHeight),
    },
  };
}

// rowsIn は、高さ height の中に、一部でも入る行の数である。
function rowsIn(height: number, cellHeight: number): number {
  return Math.max(0, Math.ceil(height / cellHeight));
}

type Selection = NonNullable<ReturnType<Terminal["getSelectionPosition"]>>;

// matchIsUnderColumnsOf は、一致が帯 bar と同じ列にあるかである。広いペインでは帯が右に寄り、左にある一致は隠れない。
// 行を折り返して続く一致は、行の端から端までとみなす。
function matchIsUnderColumnsOf(bar: DOMRect, { start, end }: Selection, columns: { left: number; right: number; cellWidth: number }): boolean {
  const wraps = start.y !== end.y;
  const left = wraps ? columns.left : columns.left + start.x * columns.cellWidth;
  const right = wraps ? columns.right : columns.left + end.x * columns.cellWidth;
  return right > bar.left && left < bar.right;
}

// topLineShowing は、アドオンのスクロールが済んだあとに、画面のいちばん上に出る行である。アドオンは、画面の外の一致を
// 真ん中へ動かす。滑らかなスクロールの設定では、その動きが終わるまで viewportY が変わらないので、行き先を求める。
// topLineBefore は、アドオンに探させる前に、画面のいちばん上に出ていた行である。
export function topLineShowing({ match, rows, lastTopLine }: SearchScreen, topLineBefore: number): number {
  if (match.firstLine >= topLineBefore && match.firstLine < topLineBefore + rows) return topLineBefore;
  return Math.max(0, Math.min(lastTopLine, match.firstLine - Math.floor(rows / 2)));
}
