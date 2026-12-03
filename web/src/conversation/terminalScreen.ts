// TerminalScreen は、チャットからの操作が、ターミナルの画面の進み具合を知るための口である。
export type TerminalScreen = {
  // redrawn は、ターミナルが次の出力を描き、until が true を返すまで待つ。limitMs までに来なければ false。
  // 待ち始めてから送ること。何かが描かれただけでは、送ったものをプログラムが受け取ったとは限らないので、until で
  // 待つ画面を必ず言う。
  redrawn: (limitMs: number, until: () => boolean) => Promise<boolean>;
  // shownText は、プログラムがいま描いている1画面ぶんの文字を返す。
  shownText: () => string;
};
