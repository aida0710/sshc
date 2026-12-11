import type { TerminalScreen } from "./terminalScreen";

// attachableImageTypes は、Claude Code に渡せる画像の種類である（エンジンが受け取る種類と同じ）。
export const attachableImageTypes = ["image/png", "image/jpeg", "image/gif", "image/webp"];
// maximumAttachedImageBytes は、Claude Code に渡す画像1枚の大きさの上限である。エンジンの受け口の上限
// （httpserver の MaxConversationImageBodyCeiling）と同じにする。
export const maximumAttachedImageBytes = 20 << 20;
// imageReadLimitMs は、画像の場所を貼り付けてから、Claude Code が読んで入力欄に印を出すまで待つ上限である。
// 大きい画像でも1秒ほどで出る。
const imageReadLimitMs = 15_000;
// imageMark は、Claude Code が、読んだ画像の代わりに入力欄に出す印の始まりである（[Image #1]）。
const imageMark = "[Image #";

// ImageHandOver は、画像1枚を Claude Code に渡した結果である。no-claude-code は、ターミナルの前面に Claude Code が
// いなかった。not-read は、場所を貼り付けたが、Claude Code が読んだ印が出なかった。
export type ImageHandOver = "read" | "no-claude-code" | "not-read";

// ClaudeCodeInput は、画像を渡す先の Claude Code である。
export type ClaudeCodeInput = {
  // attach は、画像を Claude Code と同じマシンのファイルに書き、その場所を返す。前面に Claude Code がいなければ null。
  attach: (image: Blob) => Promise<string | null>;
  screen: Pick<TerminalScreen, "redrawn" | "shownText">;
  sendPaste: (text: string) => void;
};

function imageMarkCount(text: string): number {
  return text.split(imageMark).length - 1;
}

// handImageToClaudeCode は、画像1枚を Claude Code の入力欄へ渡す。
//
// 画像は、Claude Code と同じマシン（SSH のセッションなら接続先）のファイルに書き、その場所を Claude Code の入力欄に
// 貼り付ける。Claude Code は貼り付けた場所の画像を読み、入力欄に [Image #n] の印を出す。読み終える前に文や次の画像を
// 送ると画像が付かないので（2.1.335 で確認）、印が出るまで待ってから結果を返す。
export async function handImageToClaudeCode(image: Blob, { attach, screen, sendPaste }: ClaudeCodeInput): Promise<ImageHandOver> {
  const path = await attach(image);
  if (path === null) return "no-claude-code";
  const marksBefore = imageMarkCount(screen.shownText());
  const read = screen.redrawn(imageReadLimitMs, () => imageMarkCount(screen.shownText()) > marksBefore);
  sendPaste(path);
  return (await read) ? "read" : "not-read";
}
