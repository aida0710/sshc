import { useLayoutEffect, useState, type RefObject } from "react";

// useElementHeight は、要素の高さ（px、枠を含む）を返し、大きさが変わるたびに測り直す。
// 測る前と、表示されていないあいだは 0 を返す。描く前に測るので、測る前の高さで描いた画面は出ない。
export function useElementHeight(element: RefObject<HTMLElement | null>): number {
  const [height, setHeight] = useState(0);

  useLayoutEffect(() => {
    const target = element.current;
    if (target === null) return;
    const measure = () => setHeight(target.getBoundingClientRect().height);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(target);
    return () => observer.disconnect();
  }, [element]);

  return height;
}
