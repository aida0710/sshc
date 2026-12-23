// Change は、元の行の [start, end) を lines に置き換える変更である。
type Change = { start: number; end: number; lines: string[] };

// 行ごとに比べる表の大きさ（行数×行数）の上限。4,000,000 は 2,000 行ずつにあたり、比べ終えるまで 0.1 秒もかからない。
// 超えるときは、違いの始めから終わりまでを1つの変更とみなす。
const lineComparisonLimit = 4_000_000;

// reapplyEdit は、before を編集した edited を、before から after に変わったファイルに当て直す。編集したところと
// ファイルが変わったところが重なるか隣り合うときは、どちらを残すかを決められないので null を返す。
export function reapplyEdit({ before, edited, after }: { before: string; edited: string; after: string }): string | null {
  const original = before.split("\n");
  const edits = changesBetween(original, edited.split("\n"));
  const elsewhere = changesBetween(original, after.split("\n"));
  if (edits.some((edit) => elsewhere.some((change) => meet(edit, change)))) return null;
  const merged = [...original];
  // 後ろから当てると、前の変更の行の番号がずれない。
  const fromTheEnd = [...edits, ...elsewhere].sort((left, right) => right.start - left.start);
  for (const { start, end, lines } of fromTheEnd) merged.splice(start, end - start, ...lines);
  return merged.join("\n");
}

function meet(left: Change, right: Change): boolean {
  return left.start <= right.end && right.start <= left.end;
}

// changesBetween は、before を after にする変更を、前から順に返す。
function changesBetween(before: string[], after: string[]): Change[] {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1;
  let beforeEnd = before.length;
  let afterEnd = after.length;
  while (beforeEnd > start && afterEnd > start && before[beforeEnd - 1] === after[afterEnd - 1]) {
    beforeEnd -= 1;
    afterEnd -= 1;
  }
  if (beforeEnd === start && afterEnd === start) return [];
  const removed = before.slice(start, beforeEnd);
  const added = after.slice(start, afterEnd);
  if (removed.length * added.length > lineComparisonLimit) return [{ start, end: beforeEnd, lines: added }];
  return changesByLine(removed, added).map((change) => ({ ...change, start: change.start + start, end: change.end + start }));
}

// changesByLine は、共通する行が最も多く残るように、行ごとの変更に分ける。
function changesByLine(before: string[], after: string[]): Change[] {
  const width = after.length + 1;
  // common[i * width + j] は、before の i 行目から後ろと after の j 行目から後ろに共通する行の数。
  const common = new Uint32Array((before.length + 1) * width);
  for (let i = before.length - 1; i >= 0; i -= 1) {
    for (let j = after.length - 1; j >= 0; j -= 1) {
      common[i * width + j] = before[i] === after[j]
        ? common[(i + 1) * width + j + 1]! + 1
        : Math.max(common[(i + 1) * width + j]!, common[i * width + j + 1]!);
    }
  }
  const changes: Change[] = [];
  let open: Change | null = null;
  let i = 0;
  let j = 0;
  while (i < before.length || j < after.length) {
    if (i < before.length && j < after.length && before[i] === after[j]) {
      open = null;
      i += 1;
      j += 1;
      continue;
    }
    if (open === null) {
      open = { start: i, end: i, lines: [] };
      changes.push(open);
    }
    if (j >= after.length || (i < before.length && common[(i + 1) * width + j]! >= common[i * width + j + 1]!)) {
      i += 1;
      open.end = i;
    } else {
      open.lines.push(after[j]!);
      j += 1;
    }
  }
  return changes;
}
