import { useTouchTerminal } from "../terminal/touchMode";
import { mobileViewportQuery, useMediaQuery } from "../ui/useMediaQuery";
import { useScreenInterface } from "./presetInterface";

// PC 向けの表示（プリセットの interface.desktopOptimization）は、PC の組み方の画面で、右クリック・ダブルクリック・
// ドラッグでできる操作のための［…］を省き、残る操作のよく使うものをボタンにする。既定はオンで、off のときだけ
// 省かない。スマホの組み方では、名前の変更もドラッグもボタンとメニューが入口なので、設定によらず省かない。

// useDesktopOptimized は、いまの画面で PC 向けの表示が効いているかである。
export function useDesktopOptimized(): boolean {
  const optimizationOff = useScreenInterface().desktopOptimization === "off";
  const phoneLayout = useMediaQuery(mobileViewportQuery);
  return !optimizationOff && !phoneLayout;
}

// useDragReplacesMenuItems は、ドラッグでできる操作を、サイドバーの行のメニューに出さないかである。PC 向けの表示が
// 効いていて、マウスで操作しているとき（プリセットのタッチ操作の自動判定か、固定した設定）だけ出さない。指では行を
// ドラッグできないので、PC の大きさのタブレットではメニューに出す。スマホの組み方を先に除くのは、マウスに固定した
// プリセットが、リモートセッションではスマホにも効くためである。
export function useDragReplacesMenuItems(): boolean {
  const desktopOptimized = useDesktopOptimized();
  const touch = useTouchTerminal();
  return desktopOptimized && !touch;
}
