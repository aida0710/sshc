import type { Terminal } from "@xterm/xterm";
import { cursorLineRows, textBeforeCursor } from "./cursorLineText";

// resizeRewritingCursorLine は、ターミナルの大きさを変え、幅が変わったら、カーソルのある行を、カーソルまで新しい幅で
// 書き直す。
//
// xterm.js は、幅が変わってもカーソルのある行を折り返し直さない（reflowCursorLine は既定で無効）。シェルが新しい幅で
// プロンプトを描き直すためである。sshcエンジンが接続の途中で書く問い（ホスト鍵、パスワード）は、誰も描き直さない。
// 裏で開いたセッションは80桁で始まり、スマホは向きを変えると幅が変わるので、書き直さないと「… continue connecting
// (yes/no)? 」の終わりが切れ、答えが最後の字の上に重なる。問いのカーソルの後ろには何も無いので、カーソルまでを書けば
// 足りる。
export function resizeRewritingCursorLine(view: Terminal, resize: () => void): void {
  const columns = view.cols;
  const text = textBeforeCursor(view);
  resize();
  if (view.cols === columns || text === "") return;
  const rows = cursorLineRows(view);
  // Back to the first row of the line, every one of its rows cleared (not the screen below it), then the text.
  const up = (count: number) => (count > 0 ? `\x1b[${count}A` : "");
  const clear = Array.from({ length: rows }, () => "\x1b[2K").join("\x1b[B");
  view.write(`\r${up(rows - 1)}${clear}\r${up(rows - 1)}${text}`);
}
