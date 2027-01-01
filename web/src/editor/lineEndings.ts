type Line = { text: string; ending: string };

// splitLines は、Monaco と同じ所（CRLF、CR、LF）で行に分ける。最後の行の ending は空になる。
function splitLines(contents: string): Line[] {
  // 区切りを括弧で囲んだ split は、行の文と改行を交互に返す。
  const parts = contents.split(/(\r\n|\r|\n)/);
  return Array.from({ length: (parts.length + 1) / 2 }, (_, index) => ({
    text: parts[index * 2] ?? "",
    ending: parts[index * 2 + 1] ?? "",
  }));
}

// prevailingEnding は、足した行に付ける改行である。Monaco が混在を統一するときと同じく、CR を含む改行が
// 半分を超えれば CRLF、そうでなければ LF にする。改行が1つも無ければ空になる。
function prevailingEnding(lines: readonly Line[]): string {
  const endings = lines.map((line) => line.ending).filter((ending) => ending !== "");
  if (endings.length === 0) return "";
  return endings.filter((ending) => ending !== "\n").length > endings.length / 2 ? "\r\n" : "\n";
}

// keepLineEndings は、入力欄が改行コードを統一して返した edited に、打つ前の文 source の改行コードを戻す。
// Monaco は混在する改行を多いほうに、textarea は全部を LF に変える。そのまま保存すると、触っていない行まで
// 書き換わる。行の数が同じなら同じ番号の行どうし、違えば、先頭からと末尾からの文が同じ行どうしを対応させる。
export function keepLineEndings(source: string, edited: string): string {
  const before = splitLines(source);
  const after = splitLines(edited);
  const shorter = Math.min(before.length, after.length);
  let head = 0;
  while (head < shorter && before[head]?.text === after[head]?.text) head += 1;
  let tail = 0;
  while (tail < shorter - head && before.at(-1 - tail)?.text === after.at(-1 - tail)?.text) tail += 1;

  const removedLines = before.length - after.length;
  const added = prevailingEnding(before);
  function endingOf({ ending }: Line, index: number): string {
    if (ending === "") return "";
    if (removedLines === 0 || index < head) return before[index]?.ending || added || ending;
    if (index >= after.length - tail) return before[index + removedLines]?.ending || added || ending;
    return added || ending;
  }
  return after.map((line, index) => line.text + endingOf(line, index)).join("");
}
