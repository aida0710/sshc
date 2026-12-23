import { mobileViewportQuery, useMediaQuery } from "../ui/useMediaQuery";
import { useTouchTerminal } from "./touchMode";

// useMouseDesktop は、PC の組み方の画面をマウスで操作しているかである。そのときは、右クリック・ダブルクリック・
// ドラッグでできるので、行やタブの［…］を省いてよく使う操作をボタンにし、ドラッグでできる操作をサイドバーの
// メニューに出さない。
//
// マウスかタッチかは、プリセットのタッチ操作（自動判定か、固定した設定）で決める。指では行をドラッグできないので、
// PC の大きさのタブレットでは［…］とすべての操作を出す。スマホの組み方をマウスの設定によらず除くのは、マウスに
// 固定したプリセットが、リモートセッションではスマホにも効くためである。
export function useMouseDesktop(): boolean {
  const phoneLayout = useMediaQuery(mobileViewportQuery);
  const touch = useTouchTerminal();
  return !phoneLayout && !touch;
}
