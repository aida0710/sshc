import type { PanePlacement } from "../splitView/geometry";

// TerminalSize は、ターミナルの桁数と行数である。
export type TerminalSize = { cols: number; rows: number };

// OpeningTerminal は、これから開いて画面に出すセッションのうち、ターミナルの大きさを決めるものである。
export type OpeningTerminal = {
  // alias は、開く接続先。ローカルシェルと、保存していない接続先では undefined。
  alias: string | undefined;
  // pane は、分割表示の中に開くときの、ペインの置き場所。1つだけで出すときは undefined。
  pane?: PanePlacement["style"] | undefined;
};
