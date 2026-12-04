import { noTerminalProgress, type TerminalProgress } from "./osc9Progress";

// headerProgress は、ペインのヘッダーの下の線に出す進み具合を決める。
//
// どこまで進んだか、失敗、一時停止は、プログラムが報告したとおり（OSC 9;4）に出す。どこまでか分からない作業は、
// プログラムがそう報告したときと、作業中だと知らせてきたとき（OSC 7501）に、流れる光で出す。Claude Code は
// OSC 9;4 を送らないので、作業中の知らせからも出さないと、ターミナルだけの表示には作業中の合図が出ない。
// チャットが見えていて作業中のあいだは、会話の終わりの「作業中」の表示が同じことを知らせるので、ここには出さない。
export function headerProgress({ reported, working, chatShown }: { reported: TerminalProgress; working: boolean; chatShown: boolean }): TerminalProgress {
  if (reported.state !== "none" && reported.state !== "indeterminate") return reported;
  if (working && chatShown) return noTerminalProgress;
  return working || reported.state === "indeterminate" ? { state: "indeterminate" } : noTerminalProgress;
}
