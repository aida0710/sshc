import type { DirectoryComparison } from "./api";
import { ancestorPaths } from "./transfers";

// 比較の画面で選択している差分。フォルダを選択しているあいだは、配下の差分もすべて選択している。フォルダは中身ごと
// コピーするので、チェックを外したファイルまで上書きしないためである。

// selectableDifferences は、選択できる差分の相対パスである。比較できなかったものは、同じかどうかが分からないので選べない。
function selectableDifferences(comparison: DirectoryComparison): string[] {
  return comparison.entries.filter((entry) => entry.status !== "same" && entry.status !== "unverified").map((entry) => entry.relativePath);
}

// allDifferencesSelected は、比較した直後の選択。どれを上書きするかはコピーの前に確認するので、差分をすべて選択しておく。
export function allDifferencesSelected(comparison: DirectoryComparison): Set<string> {
  return new Set(selectableDifferences(comparison));
}

export function differenceToggled(comparison: DirectoryComparison, selected: ReadonlySet<string>, relativePath: string): Set<string> {
  const selectable = selectableDifferences(comparison);
  const inside = (folder: string) => selectable.filter((path) => path.startsWith(`${folder}/`));
  const next = new Set(selected);
  if (selected.has(relativePath)) {
    for (const path of [relativePath, ...inside(relativePath), ...ancestorPaths(relativePath)]) next.delete(path);
    return next;
  }
  for (const path of [relativePath, ...inside(relativePath)]) next.add(path);
  // 配下がすべてそろったフォルダは、フォルダごと選択した状態に戻す。深い方から見る。
  for (const folder of ancestorPaths(relativePath).reverse()) {
    if (selectable.includes(folder) && inside(folder).every((path) => next.has(path))) next.add(folder);
  }
  return next;
}
