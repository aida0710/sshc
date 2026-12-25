// Claude Code の許可の確認は、問いの文の下に「❯ 1. Yes」「  2. Yes, and don't ask again for …」「  3. No」の形の
// 選択肢を並べる。数字のキーを押すと、その番号の選択肢で答える（2.1.337 で確かめた）。選択肢の数と文は、ツールと
// 設定で変わるので、画面に出ている選択肢を読む。

// optionRow は、選択肢の1行目である。選んでいる行だけ、番号の前に ❯ が付く。
const optionRow = /^(?<lead> *(?:❯ +)?)(?<number>[1-9])\. (?<label>\S.*)$/u;
// paneBorders は、tmux が左右に分けたペインの境目の線である。選択肢の行に混ざっていれば、隣のペインの文字も
// 混ざっているので、選択肢を読まない。
const paneBorders = /[│┃║]/u;
// permissionHeadings は、許可の確認の選択肢の上に出る問いかけの言葉である。sshc エンジンが確認を読む印
// （internal/terminal/claude_code_prompt.go の claudeCodePromptShapes）と同じものを使う。
const permissionHeadings = ["Do you want", "Would you like to proceed?", "Exit plan mode?"];
// ruleRow は、Claude Code がペインを横切って描く線か、上下に分けたペインの境目である。
const ruleRow = /^ *[─╌]/u;
// dialogTop は、確認の上の端の線である。確認の中の区切り（innerRule）と、確認の中身の行（番号か │ で始まる）とは違う。
const dialogTop = /^─+$/u;
const innerRule = /^ *╌+$/u;
// permissionQuestion は、確認の中身のすぐ下の、問いかけの1行目である。
const permissionQuestion = /^ *(?:Do you want|Would you like|Exit plan mode)/u;
// hiddenRows は、画面に収まらずに隠れた行の数である（"↑ 36 more lines"）。
const hiddenRows = /^ *[↑↓] \d+ more lines?$/u;
// rightMargin は、Claude Code が選択肢の文を折り返すときに、画面の右の端に空ける桁数である（2.1.358 で確認）。
const rightMargin = 1;
// inputMark は、Claude Code がユーザーの次のメッセージを受け取る行の先頭である。確認を出しているあいだは出ない。
const inputMark = "❯";

type OptionRow = {
  number: number;
  label: string;
  selected: boolean;
  // textColumn は、選択肢の文が始まる桁である。折り返した続きの行は、この桁から始まる。
  textColumn: number;
};

type OptionBlock = {
  labels: string[];
  // firstRow は1つ目の選択肢の行の位置、endRow は並びのすぐ下の行の位置である。
  firstRow: number;
  endRow: number;
  textColumn: number;
  // selected は、❯ が付いた選択肢の位置（0 から）である。確認の画面なら1つだけになる。
  selected: number[];
  // lastRow は、いま読んでいる選択肢の最後の行である。説明の行に入ったら null にし、そのあとの行をつながない。
  lastRow: string | null;
};

// PermissionScreenSubject は、画面の許可の確認の、何を許可するのかを書いた所（コマンド、ファイルの中身、差分）である。
// 画面のとおりの行のまま持つ。cut は、画面に収まらずに、一部が隠れていることである。
export type PermissionScreenSubject = { text: string; cut: boolean };

// ClaudeCodePermissionPrompt は、画面に出ている許可の確認である。options は選択肢の文を番号の順に、selected は
// ❯ が付いた選択肢の位置（0 から）を持つ。
export type ClaudeCodePermissionPrompt = { options: string[]; selected: number; subject: PermissionScreenSubject };

// claudeCodePermissionPrompt は、ターミナルの画面（1画面ぶんの文字。行の右の空白は除いたもの）から、Claude Code の
// 許可の確認を読む。columns は画面の桁数で、折り返した行をつなぐのに使う。読めないとき（選択肢が画面に収まって
// いない、隣のペインの文字が混ざっている、確認ではない）は null。
export function claudeCodePermissionPrompt(screenText: string, columns: number): ClaudeCodePermissionPrompt | null {
  const rows = screenText.split("\n");
  const block = lastOptionBlock(rows, columns);
  if (block === null || block.labels.length < 2 || block.selected.length !== 1) return null;
  if (block.labels.some((label) => paneBorders.test(label))) return null;
  if (!asksPermission(rows.slice(0, block.firstRow)) || !isStillAsking(rows.slice(block.endRow))) return null;
  return { options: block.labels, selected: block.selected[0]!, subject: permissionSubject(rows, block) };
}

// permissionSubject は、確認の上の端から問いかけまでの行を返す。上の端の線が画面に無ければ、確認が画面より長く、始めの
// 行が隠れている。
function permissionSubject(rows: readonly string[], block: OptionBlock): PermissionScreenSubject {
  const above = rows.slice(0, block.firstRow);
  const top = above.map((row) => dialogTop.test(row)).lastIndexOf(true);
  const question = above.map((row) => permissionQuestion.test(row)).lastIndexOf(true);
  // 確認の行は、どれも1桁下げて書いてある。
  const text = above.slice(top + 1, question === -1 ? undefined : question).map((row) => innerRule.test(row) ? "" : row.replace(/^ /u, "").trimEnd());
  return { text: text.join("\n").replace(/^\n+|\n+$/gu, "").replace(/\n{3,}/gu, "\n\n"), cut: top === -1 || rows.slice(block.endRow).some((row) => hiddenRows.test(row)) };
}

// lastOptionBlock は、画面のいちばん下の、1から続く番号の選択肢の並びを返す。
function lastOptionBlock(rows: readonly string[], columns: number): OptionBlock | null {
  let finished: OptionBlock | null = null;
  let current: OptionBlock | null = null;
  for (const [index, row] of rows.entries()) {
    const option = readOptionRow(row);
    if (current !== null && option?.number === current.labels.length + 1) {
      addOption(current, option, row);
      current.endRow = index + 1;
      continue;
    }
    if (current !== null && option === null && isContinuation(row, current.textColumn)) {
      followOption(current, row, columns);
      current.endRow = index + 1;
      continue;
    }
    if (current !== null) finished = current;
    current = null;
    if (option?.number === 1) {
      current = { labels: [], firstRow: index, endRow: index + 1, textColumn: 0, selected: [], lastRow: null };
      addOption(current, option, row);
    }
  }
  return current ?? finished;
}

// asksPermission は、選択肢の上の、線までの行に、許可の確認の問いかけがあるかを返す。
function asksPermission(rowsAbove: readonly string[]): boolean {
  let start = rowsAbove.length;
  while (start > 0 && !ruleRow.test(rowsAbove[start - 1]!)) start -= 1;
  const question = rowsAbove.slice(start).map((row) => row.trim()).join(" ");
  return permissionHeadings.some((heading) => question.includes(heading));
}

// isStillAsking は、選択肢の下の行が、まだ尋ねている確認のものでありうるかを返す。sshc エンジンの endsAfter
// （internal/terminal/claude_code_prompt.go）と同じ見方で、Claude Code の答えに引用された選択肢や、`cat` が出した
// 同じ文と見分ける。確認は選択肢のあとを字下げし、入力の行を出さない。画面の最後の行は tmux のステータス行でありうる。
function isStillAsking(rowsBelow: readonly string[]): boolean {
  for (const [index, row] of rowsBelow.entries()) {
    if (index === rowsBelow.length - 1) return true;
    if (ruleRow.test(row)) return !rowsBelow[index + 1]!.startsWith(inputMark);
    if (row !== "" && !row.startsWith(" ")) return false;
  }
  return true;
}

function readOptionRow(row: string): OptionRow | null {
  const groups = optionRow.exec(row)?.groups;
  if (groups === undefined) return null;
  const lead = groups.lead!;
  const number = groups.number!;
  return { number: Number(number), label: groups.label!, selected: lead.includes("❯"), textColumn: lead.length + number.length + 2 };
}

function addOption(block: OptionBlock, option: OptionRow, row: string) {
  if (option.selected) block.selected.push(block.labels.length);
  block.labels.push(option.label);
  block.textColumn = option.textColumn;
  block.lastRow = row;
}

function isContinuation(row: string, textColumn: number): boolean {
  return row.length > textColumn && row.slice(0, textColumn).trim() === "" && row[textColumn] !== " ";
}

// followOption は、選択肢の下の行を、折り返した続きならその選択肢の文につなぎ、そうでなければ説明の行として読み飛ばす。
// Claude Code は、次の語が前の行に入るなら前の行に置き、入らないときだけ次の行へ送る。1行より長い語は、行の端で切る。
function followOption(block: OptionBlock, row: string, columns: number) {
  const usable = columns - rightMargin;
  const previous = block.lastRow;
  const text = row.slice(block.textColumn);
  const firstWord = text.split(" ")[0]!;
  if (previous === null || previous.length + 1 + firstWord.length <= usable) {
    block.lastRow = null;
    return;
  }
  const lastWord = previous.split(" ").at(-1)!;
  const wordCut = previous.length >= usable && lastWord.length + firstWord.length > columns - block.textColumn;
  block.labels[block.labels.length - 1] += (wordCut ? "" : " ") + text;
  block.lastRow = row;
}
