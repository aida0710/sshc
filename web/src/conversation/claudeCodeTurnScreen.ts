import { claudeCodeInputTop, rowText } from "./claudeCodeInputDraft";
import type { ScreenCell } from "./terminalScreen";

// 作業中の Claude Code は、入力欄の上に、作業中の印の行（✻ Misting… (3s · ↓ 68 tokens)）か、書きかけの返事を出す。
// 返事を書いているあいだは、印の行が消える。API を再試行しているあいだは、印の行が、理由と、次に試すまでの秒数と、
// 回数を言う。どちらも会話の記録には無い（2.1.357 の画面で確かめた）。
//
// 返事を終えても、バックグラウンドで動かしたコマンドやエージェントが残っているあいだ、Claude Code は作業中と報告し
// 続ける。画面では、作業中の印の行が、終えたことと残っているものを言う行（✻ Cooked for 3s · done 2:32 PM · 1 shell
// still running、✻ Waiting for 1 background agent to finish）に替わる。作業を止めた
// あとは、止めたことを言う行になる（2.1.358 の画面で確かめた）。

// ClaudeCodeTurn は、作業中の Claude Code の画面から読めた、進み具合である。
export type ClaudeCodeTurn =
  // retrying は、API の再試行である。reason は、Claude Code が言う理由である（"429 Too many requests"）。理由を
  // 言わないうちは ""。seconds は、次に試すまでの秒数で、試している最中は null。
  | { kind: "retrying"; reason: string; attempt: number; limit: number; seconds: number | null }
  // replying は、書きかけの返事の、最後の数行である。
  | { kind: "replying"; lines: readonly string[] }
  // background は、返事を終えるか止められて、バックグラウンドのコマンドやエージェントが終わるのを待っていることである。
  // Esc を送っても何も止まらず、送った文は順番を待たずに次の依頼になる。
  | { kind: "background" };

// shownReplyLines は、書きかけの返事のうち、出す行の数である。進んでいることが分かり、返事が届いて置き換わったときに
// 会話の位置が大きく動かない長さにする。
const shownReplyLines = 6;

// replyMark は、返事の1行目の印である。続きの行は、印と空白のぶん（indent）を下げて書く。
const replyMark = "● ";
const indent = "  ";
// toolOutputMark は、ツールの呼び出しの下に出る行の始まりである。
const toolOutputMark = `${indent}⎿`;
// apiRetry は、再試行の行である。返事の中の同じ文は、印（●）か字下げで始まるので当たらない。
const apiRetry = /^[^\s●] (.+?) · retrying(?:…| in (\d+)s) · attempt (\d+)\/(\d+)$/u;
// unnamedReason は、始めの2回の再試行で、理由の代わりに出る言葉である。
const unnamedReason = "API error";
// workingLine は、作業中の印の行の1行目である。動きを減らす設定では、返事と同じ印（●）で始まる。狭い画面では、括弧の
// 途中で折り返す。
const workingLine = /^\S \S.*…(?: \(.*)?$/u;
// waitsForBackground は、返事を終えて、バックグラウンドのものを待っているときの行である。狭い画面では折り返す。
// 言い回しが変わると読めなくなり、作業中と出したままになる。make qa-claude-code が、本物の画面を撮り直して確かめる。
const waitsForBackground = /^✻ .*(?:still running|to finish)$/u;
// stoppedByUser は、作業を止めた所に出る行である（"⎿  Interrupted · What should Claude do instead?"）。狭い画面では終わりが
// 「…」で切られる。⎿ の後ろには、改行しない空白（U+00A0）も入る。これが入力欄のすぐ上にあって、まだ作業中と報告して
// いるのは、エージェントが残っているときである。
const stoppedByUser = /^(?:\S| *⎿)\s+Interrupted · What\b/u;
// scrolledBackHint は、Claude Code の中でさかのぼって読んでいるときに、会話の下の端に重なる案内である。入力欄の上に
// あるのは、いま書いている所ではない。
const scrolledBackHint = /Jump to bottom \(/u;

// claudeCodeTurnOnScreen は、作業中の Claude Code の画面から、進み具合を読む。読めなければ null。画面だけでは、書き終えた
// 返事と書きかけの返事を見分けられないので、Claude Code が作業中と報告しているあいだだけ使う。
export function claudeCodeTurnOnScreen(rows: readonly (readonly ScreenCell[])[]): ClaudeCodeTurn | null {
  const inputTop = claudeCodeInputTop(rows);
  if (inputTop === null) return null;
  // 入力欄のすぐ上の1行は、短い知らせ（effort など）を右に寄せて出す場所で、会話ではない。
  const above = rows.slice(0, Math.max(0, inputTop - 1)).map(rowText);
  while (above.at(-1) === "") above.pop();
  const lastParagraph = above.slice(above.lastIndexOf("") + 1);
  return apiRetryIn(lastParagraph) ?? backgroundWaitIn(lastParagraph) ?? unfinishedReplyIn(above, lastParagraph);
}

// asOneRow は、折り返した段落を1行に戻す。続きの行は字下げされている。
function asOneRow(paragraph: readonly string[]): string {
  return paragraph.map((row, index) => (index === 0 ? row : row.trim())).join(" ");
}

// apiRetryIn は、再試行の行を読む。狭い画面では折り返し、続きは字下げされる。
function apiRetryIn(paragraph: readonly string[]): ClaudeCodeTurn | null {
  const read = apiRetry.exec(asOneRow(paragraph));
  if (read === null) return null;
  const [, reason = "", seconds, attempt, limit] = read;
  return { kind: "retrying", reason: reason === unnamedReason ? "" : reason, attempt: Number(attempt), limit: Number(limit), seconds: seconds === undefined ? null : Number(seconds) };
}

function backgroundWaitIn(paragraph: readonly string[]): ClaudeCodeTurn | null {
  const waits = waitsForBackground.test(asOneRow(paragraph)) || paragraph.some((row) => stoppedByUser.test(row));
  return waits ? { kind: "background" } : null;
}

function unfinishedReplyIn(above: readonly string[], lastParagraph: readonly string[]): ClaudeCodeTurn | null {
  if (workingLine.test(lastParagraph[0] ?? "")) return null;
  const start = above.map((row) => row !== "" && !row.startsWith(indent)).lastIndexOf(true);
  // 長い返事の始まりは、画面の上へ流れて見えない。そのときは、画面の上の端から返事が続いている。
  if (start !== -1 && !above[start]!.startsWith(replyMark)) return null;
  const reply = above.slice(Math.max(0, start));
  if (reply.some((row) => row.startsWith(toolOutputMark) || scrolledBackHint.test(row))) return null;
  const lines = reply.map((row) => row.slice(indent.length)).filter((line) => line.trim() !== "").slice(-shownReplyLines);
  return lines.length === 0 ? null : { kind: "replying", lines };
}
