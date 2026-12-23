// ScreenCell は、画面の1マスの文字と飾りである。全角の字の右半分のマスは含めない。
export type ScreenCell = {
  text: string;
  // dim は、薄い字（SGR 2）かである。
  dim: boolean;
  // inverse は、字と地の色を入れ替えたマス（SGR 7）かである。Claude Code は、自分のカーソルをこれで描く。
  inverse: boolean;
};

// TerminalScreen は、チャットからの操作が、ターミナルの画面の進み具合を知るための口である。
export type TerminalScreen = {
  // redrawn は、ターミナルが次の出力を描き、until が true を返すまで待つ。limitMs までに来なければ false。
  // 待ち始めてから送ること。何かが描かれただけでは、送ったものをプログラムが受け取ったとは限らないので、until で
  // 待つ画面を必ず言う。
  redrawn: (limitMs: number, until: () => boolean) => Promise<boolean>;
  // watchRedraws は、ターミナルが出力を描くたびに onRedrawn を呼ぶ。返す関数で止める。
  watchRedraws: (onRedrawn: () => void) => () => void;
  // shownText は、プログラムがいま描いている1画面ぶんの文字を返す。
  shownText: () => string;
  // shownCells は、shownText と同じ1画面ぶんを、行ごとのマスの並びで返す。字の飾りで見分けるときに使う。
  shownCells: () => ScreenCell[][];
  // columns は、画面の桁数である。shownText は行の右の空白を除くので、行が端まで埋まっているかはこれと比べる。
  columns: () => number;
};
