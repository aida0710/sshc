// KeyBarFit は、キーバーの行の1列の幅である。キーは1列を使い、名前の長いキーだけが2列以上を使う（keyColumns.ts）。
// scrolls は、行に収まらず横にスクロールするか。
export type KeyBarFit = { keyWidth: number; scrolls: boolean };

// keyBarFit は、行の幅 rowWidth に columnCount 列のキー（行の端に固定するキーも含む）を並べるときの、1列の幅を決める。
// 全部が minimumKeyWidth 以上で収まるなら、幅を等しく分ける。収まらなければ、minimumKeyWidth 以上で入るだけの数で
// 幅をちょうど割り切る。列の幅がそろい、スクロールはキーの境目で止まる（KeyBar の scroll-snap）ので、行の端で
// 1列のキーが途中で切れない。
export function keyBarFit({ rowWidth, columnCount, minimumKeyWidth }: { rowWidth: number; columnCount: number; minimumKeyWidth: number }): KeyBarFit {
  if (columnCount * minimumKeyWidth <= rowWidth) return { keyWidth: rowWidth / Math.max(columnCount, 1), scrolls: false };
  const shown = Math.max(Math.floor(rowWidth / minimumKeyWidth), 1);
  return { keyWidth: rowWidth / shown, scrolls: true };
}
