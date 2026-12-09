import { useEffect, useState, type RefObject } from "react";

export type ScrollEdge = "left" | "right" | "bottom";

// scrollFade は、続きがあるあいだ、区画の端の 2rem をぼかす。切れた所が最後に見えないようにするため。
export const scrollFade: Record<Exclude<ScrollEdge, "left">, string> = {
  right: "[mask-image:linear-gradient(to_right,black_calc(100%-2rem),transparent)]",
  bottom: "[mask-image:linear-gradient(to_bottom,black_calc(100%-2rem),transparent)]",
};

// useScrollGoesOn は、スクロールする区画が、指した端の先にまだ続きを持つか。横に流れるタブの列（右）や、下に
// 固定したボタンの帯の上で流れるフォーム（下）、両方の端に続きを持つキーバーの行（左と右）に使い、続きがあるあいだ
// 端をぼかす（scrollFade）。
export function useScrollGoesOn(area: RefObject<HTMLElement | null>, edge: ScrollEdge): boolean {
  const [goesOn, setGoesOn] = useState(false);
  useEffect(() => {
    const element = area.current;
    if (element === null) return;
    const update = () => setGoesOn(goesOnPast(element, edge));
    update();
    element.addEventListener("scroll", update, { passive: true });
    // 中身が伸び縮みしても（欄の下に文が出るなど）区画そのものの大きさは変わらないので、子の大きさも監視する。
    const resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    const watch = () => {
      resized?.disconnect();
      resized?.observe(element);
      for (const child of Array.from(element.children)) resized?.observe(child);
    };
    watch();
    const childrenChanged = typeof MutationObserver === "undefined" ? null : new MutationObserver(() => {
      watch();
      update();
    });
    childrenChanged?.observe(element, { childList: true });
    return () => {
      element.removeEventListener("scroll", update);
      resized?.disconnect();
      childrenChanged?.disconnect();
    };
  }, [area, edge]);
  return goesOn;
}

// goesOnPast は、区画の中身が、edge の端の先に続いているか。1px の余裕を見る。幅と高さは小数で、スクロールは端の
// 少し手前で止まるため。
function goesOnPast(element: HTMLElement, edge: ScrollEdge): boolean {
  switch (edge) {
    case "left":
      return element.scrollLeft > 1;
    case "right":
      return element.scrollLeft + element.clientWidth < element.scrollWidth - 1;
    case "bottom":
      return element.scrollTop + element.clientHeight < element.scrollHeight - 1;
  }
}
