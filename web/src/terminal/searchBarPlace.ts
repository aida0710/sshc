// BarEdge は、検索の帯を重ねる、ターミナルの区画の端である。
export type BarEdge = "top" | "bottom";

// BarPlace は、検索の帯の端と、画面のいちばん上に出す行（スクロールバックの先頭から数える）である。
export type BarPlace = { edge: BarEdge; topLine: number };

type MatchLines = { firstLine: number; lastLine: number };

// SearchScreen は、検索の今の一致と、それを出す画面である。行は、スクロールバックの先頭から数える。
export type SearchScreen = {
  match: MatchLines;
  rows: number;
  // lastTopLine は、いちばん下までスクロールしたときに、画面のいちばん上に出る行である。
  lastTopLine: number;
  // hiddenRows は、帯をその端に置いたときに、端から数えて帯に隠れる行の数である。
  hiddenRows: Record<BarEdge, number>;
};

// placeShowingMatch は、一致が見える帯の端と画面の行を決める。帯は、押しているボタンが動かないように edges の先頭の端に
// 置いたままにし、まずスクロールで見せる。スクロールバックの先頭や全画面のプログラムの画面のように、スクロールしても
// 見えないときだけ、次の端へ移す。topLine は、今の画面のいちばん上の行である。
export function placeShowingMatch(screen: SearchScreen, edges: readonly [BarEdge, ...BarEdge[]], topLine: number): BarPlace {
  const { firstLine } = screen.match;
  // 何行にも折り返して続く一致は、全部が収まらなければ、初めの行を見せる。
  for (const lines of [screen.match, { firstLine, lastLine: firstLine }]) {
    for (const edge of edges) {
      const shown = nearestTopLine(screen, lines, { edge, topLine });
      if (shown !== null) return { edge, topLine: shown };
    }
  }
  return { edge: edges[0], topLine };
}

// nearestTopLine は、帯を from の端に置いて lines が見える行のうち、from からの動きがいちばん小さいものである。
// どこまで動かしても見えなければ null。
function nearestTopLine(screen: SearchScreen, lines: MatchLines, from: BarPlace): number | null {
  for (let distance = 0; distance <= screen.rows; distance += 1) {
    for (const topLine of [from.topLine - distance, from.topLine + distance]) {
      if (topLine >= 0 && topLine <= screen.lastTopLine && shows(screen, lines, { edge: from.edge, topLine })) return topLine;
    }
  }
  return null;
}

function shows(screen: SearchScreen, { firstLine, lastLine }: MatchLines, { edge, topLine }: BarPlace): boolean {
  const firstShown = topLine + (edge === "top" ? screen.hiddenRows.top : 0);
  const lastShown = topLine + screen.rows - 1 - (edge === "bottom" ? screen.hiddenRows.bottom : 0);
  return firstLine >= firstShown && lastLine <= lastShown;
}
