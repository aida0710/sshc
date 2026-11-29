// arrowKeyFocusIndex は、縦に並んだ項目の中で、key を押したときにフォーカスを移す先の位置である。下と上の矢印は
// 端で反対の端へ回り、Home と End は端へ移る。current が -1（どの項目にもフォーカスが無い）なら、下は先頭、上は末尾。
// 項目を移るキーでなければ null を返す。
export function arrowKeyFocusIndex(key: string, current: number, count: number): number | null {
  if (count === 0) return null;
  switch (key) {
    case "ArrowDown": return (current + 1) % count;
    case "ArrowUp": return current <= 0 ? count - 1 : current - 1;
    case "Home": return 0;
    case "End": return count - 1;
    default: return null;
  }
}
