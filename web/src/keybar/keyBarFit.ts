// KeyBarFit は、キーバーの行のキーの幅である。scrolls は、行に収まらず横にスクロールするか。
export type KeyBarFit = { keyWidth: number; scrolls: boolean };

// keyBarFit は、行の幅 rowWidth に keyCount 個のキー（行の端に固定するキーも含む）を並べるときの、キーの幅を決める。
// 全部が minimumKeyWidth 以上で収まるなら、幅を等しく分ける。収まらなければ、minimumKeyWidth 以上で入るだけの数で
// 幅をちょうど割り切る。キーの幅がそろい、スクロールはキーの境目で止まる（KeyBar の scroll-snap）ので、行の端で
// キーが途中で切れない。
export function keyBarFit({ rowWidth, keyCount, minimumKeyWidth }: { rowWidth: number; keyCount: number; minimumKeyWidth: number }): KeyBarFit {
  if (keyCount * minimumKeyWidth <= rowWidth) return { keyWidth: rowWidth / Math.max(keyCount, 1), scrolls: false };
  const shown = Math.max(Math.floor(rowWidth / minimumKeyWidth), 1);
  return { keyWidth: rowWidth / shown, scrolls: true };
}
