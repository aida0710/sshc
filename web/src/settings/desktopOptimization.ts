import { mobileViewportQuery, useMediaQuery } from "../ui/useMediaQuery";
import { useScreenInterface } from "./presetInterface";

// PC 向けの表示（プリセットの interface.desktopOptimization）は、PC の組み方の画面で、ダブルクリックやドラッグで
// できる操作のボタンを省く。既定はオンで、off のときだけ省かない。スマホの組み方では、名前の変更もドラッグも
// ボタンとメニューが入口なので、設定によらず省かない。

// useDesktopOptimized は、いまの画面で PC 向けの表示が効いているかである。
export function useDesktopOptimized(): boolean {
  const optimizationOff = useScreenInterface().desktopOptimization === "off";
  const phoneLayout = useMediaQuery(mobileViewportQuery);
  return !optimizationOff && !phoneLayout;
}
