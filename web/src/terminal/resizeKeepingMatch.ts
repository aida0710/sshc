import type { Terminal } from "@xterm/xterm";

// SelectedMatch は、検索のアドオンが選んだ今の一致の、初めの桁と行（スクロールバックの先頭から数える）と、長さである。
export type SelectedMatch = { column: number; row: number; length: number };

function selectedMatch(view: Terminal): SelectedMatch | null {
  const match = view.getSelectionPosition();
  if (match === undefined) return null;
  return { column: match.start.x, row: match.start.y, length: (match.end.y - match.start.y) * view.cols + match.end.x - match.start.x };
}

// resizeKeepingMatch は、画面の大きさを変える resize を行い、見えていた今の一致を選び直して、また見えるように出す
// （showMatch）。スマホで検索を開いてからキーボードが上がると、行が半分ほどに減る。xterm.js は行数が変わると選択を放し、
// アドオンは選択が無いと最後の一致を今の一致にするので、「3/5」と出ていた一致が替わって画面の外へ出る。
// 返す関数で、まだ出していなければ取りやめる。
export function resizeKeepingMatch(view: Terminal, { resize, selectMatch, showMatch }: {
  resize: () => void;
  selectMatch: (match: SelectedMatch) => void;
  showMatch: () => void;
}): () => void {
  const match = selectedMatch(view);
  const { cols, rows } = view;
  const { viewportY, baseY, cursorY } = view.buffer.active;
  const wasShown = match !== null && match.row >= viewportY && match.row < viewportY + rows;
  // スクロールバックがいっぱいだと、行が減った分だけ古い行が捨てられ、行の番号がずれる。
  const marker = wasShown ? view.registerMarker(match.row - baseY - cursorY) : null;
  resize();
  const row = marker?.line ?? -1;
  marker?.dispose();
  // 幅が変わると行の折り返しが変わり、同じ位置に同じ字があるとは限らない。
  if (match === null || row === -1 || view.cols !== cols || view.rows === rows) return () => {};
  selectMatch({ ...match, row });
  // xterm.js は、次のフレームでスクロールの範囲を新しい行数に合わせる。それより先に動かすと、前の範囲で止まる。
  const frame = requestAnimationFrame(() => {
    alignScrollToRows(view);
    showMatch();
  });
  return () => cancelAnimationFrame(frame);
}

// alignScrollToRows は、行数が変わったあとの、スクロールの位置と画面の行を合わせる。行が減ると、xterm.js は画面の行
// （viewportY）だけを進めて、スクロールの位置を前のままにする。次に動かすと、そのずれの分だけ別の行へ飛ぶ。1行動かすと、
// 画面の行がスクロールの位置に合う。端にいると動かないので、上と下へ1行ずつ動かす。
function alignScrollToRows(view: Terminal): void {
  const { smoothScrollDuration } = view.options;
  view.options.smoothScrollDuration = 0;
  view.scrollLines(-1);
  view.scrollLines(1);
  view.options.smoothScrollDuration = smoothScrollDuration ?? 0;
}
