import type { ScreenCell } from "./terminalScreen";

// Claude Code の入力欄は、横いっぱいの線（─）2本に挟まれ、1行目が印と空白で始まる。入力欄が空のあいだは、次に送る
// 文の候補や使い方の案内を薄い字（SGR 2）で出し、ユーザーが打った字は薄くない（2.1.337 の画面で確かめた）。案内の
// 1文字目だけは、カーソルが重なって反転し、薄くない（2.1.357 で確かめた）。

// inputMark は、入力欄の1行目の印である。shellModeMark は、! を打ってシェルのコマンドを打つ状態にしたときの印である。
const inputMark = "❯";
const shellModeMark = "!";
// imageMarks は、Claude Code が、貼り付けた画像の代わりに入力欄に出す印である（[Image #1]。薄くない字で出る）。チャットは
// 画像を先に渡してから文を送るので、渡しかけで止まると印だけが残る。印は送る文とつながっても文を変えないので、
// 打ちかけとは見なさない。
export const imageMarks = /\[Image #\d+\]/gu;

// inputRule は、入力欄の上下の線である。入力欄は画面の半分ほどまでしか伸びず、超えた行を隠して、隠した側の線に行の数を
// 出す（─── ↑ 16 more ───。2.1.357 で確認）。1つ目の組は、上に隠した行の数である。
const inputRule = /^─+(?: (?:↑ (\d+)|↓ \d+) more ─+)?$/u;

// InputBox は、入力欄の中身である。top は、上の線が画面の何行目かである。mark は1行目の印で、1行目が隠れていれば ""。
// rows は、画面に見えている行の、印と空白のあとの字である。
type InputBox = { top: number; mark: string; rowsAbove: number; rows: (readonly ScreenCell[])[] };

// ClaudeCodeInputText は、入力欄にある、ユーザーが打った文と画像の印である。幅で折り返した所にも改行が入る。
export type ClaudeCodeInputText = {
  text: string;
  // rowsAbove は、入力欄に収まらず、text の前に隠れている行の数である。
  rowsAbove: number;
};

// claudeCodeInputHasDraft は、ターミナルの画面の Claude Code の入力欄に、送っていない文があるかを返す。チャットの文は
// 貼り付けと Enter で送るので、入力欄に打ちかけの文があると、その後ろにつながって一緒に送られる。シェルのコマンドを
// 打つ状態のときは、チャットの文がコマンドとして動くので、これも送っていない文があるものとする。入力欄が画面に
// 見つからないとき（Claude Code が確認を出しているときなど）は false。
export function claudeCodeInputHasDraft(rows: readonly (readonly ScreenCell[])[]): boolean {
  const box = inputBox(rows);
  if (box === null) return false;
  return box.mark === shellModeMark || typedText(box).replace(imageMarks, "").trim() !== "";
}

// isClaudeCodeInputShown は、ターミナルの画面に Claude Code の入力欄があるかを返す。確認やメニューを出しているあいだは無い。
export function isClaudeCodeInputShown(rows: readonly (readonly ScreenCell[])[]): boolean {
  return inputBox(rows) !== null;
}

// claudeCodeInputTop は、入力欄の上の線が、画面の何行目（0 から）かを返す。入力欄が無ければ null。
export function claudeCodeInputTop(rows: readonly (readonly ScreenCell[])[]): number | null {
  return inputBox(rows)?.top ?? null;
}

// claudeCodeInputText は、入力欄の文を返す。入力欄が画面に見つからないとき（描き直している途中など）は null。
export function claudeCodeInputText(rows: readonly (readonly ScreenCell[])[]): ClaudeCodeInputText | null {
  const box = inputBox(rows);
  return box === null ? null : { text: typedText(box), rowsAbove: box.rowsAbove };
}

export function rowText(row: readonly ScreenCell[]): string {
  return row.map((cell) => cell.text).join("").trimEnd();
}

// inputBox は、画面のいちばん下の入力欄を返す。
function inputBox(rows: readonly (readonly ScreenCell[])[]): InputBox | null {
  const rules = rows.flatMap((row, index) => {
    const rule = inputRule.exec(rowText(row));
    return rule === null ? [] : [{ index, rowsAbove: Number(rule[1] ?? 0) }];
  });
  for (let pair = rules.length - 1; pair > 0; pair -= 1) {
    const { index: top, rowsAbove } = rules[pair - 1]!;
    const bottom = rules[pair]!.index;
    const first = rows[top + 1];
    if (first === undefined || bottom - top < 2) continue;
    const mark = first[0]?.text.trim() ?? "";
    const isFirstRow = mark === inputMark || mark === shellModeMark;
    if ((!isFirstRow && rowsAbove === 0) || (first[1]?.text.trim() ?? "") !== "") continue;
    return { top, mark, rowsAbove, rows: rows.slice(top + 1, bottom).map((row) => row.slice(2)) };
  }
  return null;
}

// typedText は、入力欄の中身から、薄い字の案内を除いた文である。
function typedText(box: InputBox): string {
  return box.rows
    .map((cells) => cells.map((cell, index) => (cell.dim || isCursorOnGuide(cell, cells[index + 1]) ? " " : cell.text)).join("").trimEnd())
    .join("\n");
}

// isCursorOnGuide は、cell が、案内の1文字目に重なったカーソルかを返す。すぐ後ろの字が薄いことで、打った文の終わりの字に
// 重ねたカーソルと見分ける。
function isCursorOnGuide(cell: ScreenCell, next: ScreenCell | undefined): boolean {
  return cell.inverse && next?.dim === true;
}
