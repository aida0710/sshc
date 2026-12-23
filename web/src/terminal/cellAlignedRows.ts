import { withoutKittyPlaceholders } from "./kittyPlaceholderText";

// 選択用の層（selectionOverlay.ts）は、画面の行を透明な文字で画面の上に重ね、選ぶのをブラウザに任せる。層の文字の
// 幅は字体が決めるが、画面の文字はマスに置かれる。WebGL のマスは画面の画素にそろえて丸めた幅で、ASCII の字体の
// 幅より細い。日本語の字（2マス）や罫線は、層では字体の幅（多くは1em）になる。ずれは行の右へ行くほど大きく
// なり、長押しが別の字を選ぶ。ここでは、字ごとに「マスの数×マスの幅」との差を字の間隔（letter-spacing）で埋める。

// ScreenCharacter は、画面の1つの字（字のまとまり）と、それが占めるマスの数である。
export type ScreenCharacter = { chars: string; cells: number };

// AlignedRun は、同じ字の間隔で並べる字の続きである。letterSpacing が null の続きは、層の間隔のまま並べる。
export type AlignedRun = { text: string; letterSpacing: number | null };

type ScreenCell = { getChars(): string; getWidth(): number };
type ScreenLine = { getCell(x: number, cell?: ScreenCell): ScreenCell | undefined };

// 字の間隔は 1/1000 px にそろえてから比べる。はかった幅の端数の違いだけで、続きを分けない。
const spacingPrecision = 1000;

// screenCharacters は、行の字を左から返す。2マスの字の右半分（幅0のマス）は飛ばし、行の終わりの空いたマスは
// 返さない（xterm.js の translateToString(true) と同じ）。reusable を渡すと、マスごとにセルを作らず、そこへ読む。
export function screenCharacters(line: ScreenLine | undefined, cols: number, reusable?: ScreenCell): ScreenCharacter[] {
  const characters: ScreenCharacter[] = [];
  let lastFilled = -1;
  for (let x = 0; x < cols; x += 1) {
    const cell = line?.getCell(x, reusable);
    if (cell === undefined) break;
    const cells = cell.getWidth();
    if (cells === 0) continue;
    const chars = withoutKittyPlaceholders(cell.getChars());
    characters.push({ chars: chars === "" ? " " : chars, cells });
    if (chars.trim() !== "") lastFilled = characters.length - 1;
  }
  return characters.slice(0, lastFilled + 1);
}

// alignedRuns は、行の字を、字ごとに要る間隔でまとめる。advance は層の字体での字の幅で、はかれない字（undefined）
// は層の間隔のまま並べる。
export function alignedRuns(
  characters: readonly ScreenCharacter[],
  { cellWidth, advance }: { cellWidth: number; advance: (chars: string) => number | undefined },
): AlignedRun[] {
  const runs: AlignedRun[] = [];
  for (const { chars, cells } of characters) {
    const width = advance(chars);
    const letterSpacing = width === undefined ? null : Math.round((cells * cellWidth - width) * spacingPrecision) / spacingPrecision;
    const last = runs.at(-1);
    if (last !== undefined && last.letterSpacing === letterSpacing) last.text += chars;
    else runs.push({ text: chars, letterSpacing });
  }
  return runs;
}
