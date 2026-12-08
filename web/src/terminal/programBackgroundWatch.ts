import type { IDisposable, ITheme, Terminal } from "@xterm/xterm";
import { programBackgroundOf, rowBackground, rowEndsPainted, xparseColour, type ProgramBackgroundFill } from "./programBackground";

// OSC 11 は地の色の設定（と問い合わせ）、OSC 111 は設定した地の色を配色のものへ戻す。
const setBackgroundOsc = 11;
const resetBackgroundOsc = 111;
// OSC 11 の問い合わせの形。色ではないので、何も変えない。
const colourQuestion = "?";

// ProgramBackgroundWatch は、1つのターミナルのプログラムの背景色を見張る。
export type ProgramBackgroundWatch = {
  // refresh は、設定（fill）が変わったときに、今の画面で色を決め直す。
  refresh: () => void;
  // themeReplaced は、ターミナルに配色を当て直したときに呼ぶ。xterm.js は配色を当て直すと、プログラムが OSC 11 で
  // 設定した地の色を捨てる（ThemeService._setTheme）。こちらも同じく捨てる。
  themeReplaced: () => void;
  dispose: () => void;
};

// watchProgramBackground は、プログラムが画面を塗ったり地の色を設定したりするのを見て、余白に使う色が変わるたびに
// changed を呼ぶ（使わないなら null）。xterm.js も OSC 11 の色で地を描くので、ハンドラーは false を返して
// xterm.js へ渡す。履歴を流し直しているあいだも読む。流し直した画面の色も、今の色だからである。
export function watchProgramBackground(view: Terminal, { fill, changed }: {
  fill: () => ProgramBackgroundFill;
  changed: (colour: string | null) => void;
}): ProgramBackgroundWatch {
  let setByProgram: string | null = null;
  let current: string | null = null;
  // redrawing は、塗っているあいだに大きさが変わり、プログラムがまだ端の行を塗り直していないあいだ真である。
  let redrawing = false;

  const decide = () => {
    const buffer = view.buffer.active;
    const theme: ITheme = view.options.theme ?? {};
    const shownLine = (row: number) => buffer.getLine(buffer.viewportY + row);
    const edge = (row: number) => rowBackground(shownLine(row), { cols: view.cols, theme });
    const bodyPainted = () => Array.from({ length: view.rows }, (_, row) => row).every((row) => rowEndsPainted(shownLine(row), { cols: view.cols, theme }));
    const mode = fill();
    // 使わない設定のあいだは、行を読まない。
    if (mode === "off") {
      settle(null);
      return;
    }
    const topRow = edge(0);
    const bottomRow = edge(view.rows - 1);
    if (topRow !== undefined && topRow === bottomRow) redrawing = false;
    settle(programBackgroundOf(mode, {
      setByProgram,
      fullScreen: buffer.type === "alternate",
      topRow,
      bottomRow,
      bodyPainted: bodyPainted(),
      redrawing,
    }, current));
  };

  const settle = (next: string | null) => {
    if (next === current) return;
    current = next;
    changed(next);
  };

  const handlers: IDisposable[] = [
    view.parser.registerOscHandler(setBackgroundOsc, (data) => {
      // OSC 11 は「;」で区切って続く色（OSC 12 のカーソルの色など）も持てる。地の色は最初の1つである。
      const spec = data.split(";")[0] ?? "";
      if (spec !== colourQuestion) {
        const colour = xparseColour(spec);
        if (colour !== undefined) setByProgram = colour;
      }
      return false;
    }),
    view.parser.registerOscHandler(resetBackgroundOsc, () => {
      setByProgram = null;
      return false;
    }),
    // 届いたものを描いたあと、多くても1フレームに1度呼ばれる。
    view.onWriteParsed(decide),
    // 代替画面を出入りしたら、塗り直しを待つのをやめる。
    view.buffer.onBufferChange(() => {
      redrawing = false;
      decide();
    }),
    view.onResize(() => {
      redrawing = current !== null;
      decide();
    }),
    // 通常の画面をさかのぼると、端に見える行が変わる（いつも、のとき）。
    view.onScroll(decide),
  ];

  return {
    refresh: decide,
    themeReplaced: () => {
      setByProgram = null;
      decide();
    },
    dispose: () => {
      for (const handler of handlers) handler.dispose();
    },
  };
}
