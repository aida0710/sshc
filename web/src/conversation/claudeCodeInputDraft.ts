import type { ScreenCell } from "./terminalScreen";

// Claude Code の入力欄は、横いっぱいの線（─）2本に挟まれ、1行目が印と空白で始まる。入力欄が空のあいだは、次に送る
// 文の候補や使い方の案内を薄い字（SGR 2）で出し、ユーザーが打った字は薄くない（2.1.337 の画面で確かめた）。

// inputMark は、入力欄の1行目の印である。shellModeMark は、! を打ってシェルのコマンドを打つ状態にしたときの印である。
const inputMark = "❯";
const shellModeMark = "!";
// imageMarks は、Claude Code が、貼り付けた画像の代わりに入力欄に出す印である（[Image #1]。薄くない字で出る）。チャットは
// 画像を先に渡してから文を送るので、渡しかけで止まると印だけが残る。印は送る文とつながっても文を変えないので、
// 打ちかけとは見なさない。
const imageMarks = /\[Image #\d+\]/gu;

type InputBox = { mark: string; cells: ScreenCell[] };

// claudeCodeInputHasDraft は、ターミナルの画面の Claude Code の入力欄に、送っていない文があるかを返す。チャットの文は
// 貼り付けと Enter で送るので、入力欄に打ちかけの文があると、その後ろにつながって一緒に送られる。シェルのコマンドを
// 打つ状態のときは、チャットの文がコマンドとして動くので、これも送っていない文があるものとする。入力欄が画面に
// 見つからないとき（Claude Code が確認を出しているときなど）は false。
export function claudeCodeInputHasDraft(rows: readonly (readonly ScreenCell[])[]): boolean {
  const box = inputBox(rows);
  if (box === null) return false;
  return box.mark === shellModeMark || hasTypedText(box.cells);
}

function rowText(row: readonly ScreenCell[]): string {
  return row.map((cell) => cell.text).join("").trimEnd();
}

function isRule(row: readonly ScreenCell[]): boolean {
  const text = rowText(row);
  return text !== "" && [...text].every((character) => character === "─");
}

// inputBox は、画面のいちばん下の入力欄の中身（1行目の印と空白のあとから、下の線の手前まで）を返す。
function inputBox(rows: readonly (readonly ScreenCell[])[]): InputBox | null {
  const rules = rows.flatMap((row, index) => (isRule(row) ? [index] : []));
  for (let pair = rules.length - 1; pair > 0; pair -= 1) {
    const top = rules[pair - 1]!;
    const bottom = rules[pair]!;
    const first = rows[top + 1];
    if (first === undefined || bottom - top < 2) continue;
    const mark = first[0]?.text ?? "";
    if ((mark !== inputMark && mark !== shellModeMark) || (first[1]?.text.trim() ?? "") !== "") continue;
    return { mark, cells: [...first.slice(2), ...rows.slice(top + 2, bottom).flat()] };
  }
  return null;
}

// hasTypedText は、入力欄の中身に、画像の印のほかに薄くない字があるかを返す。
function hasTypedText(cells: readonly ScreenCell[]): boolean {
  const typed = cells.map((cell) => (cell.dim ? " " : cell.text)).join("");
  return typed.replace(imageMarks, "").trim() !== "";
}
