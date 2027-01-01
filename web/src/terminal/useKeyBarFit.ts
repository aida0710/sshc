import { useLayoutEffect, useState, type RefObject } from "react";
import { keyBarFit, type KeyBarFit } from "../keybar/keyBarFit";

// useKeyBarFit は、キーバーの行 row の幅を測り、columnCount 列に並べるキーの1列の幅を決める（keyBarFit）。行の幅が変わるたびに
// 決め直す。測れないあいだ（描く前、幅の無い画面）は null で、行は CSS の下限の幅で並ぶ。
export function useKeyBarFit({ row, columnCount, minimumKeyWidth }: {
  row: RefObject<HTMLElement | null>;
  columnCount: number;
  minimumKeyWidth: number;
}): KeyBarFit | null {
  const [fit, setFit] = useState<KeyBarFit | null>(null);
  useLayoutEffect(() => {
    const element = row.current;
    if (element === null) return;
    const measure = () => setFit(element.clientWidth === 0 ? null : keyBarFit({ rowWidth: element.clientWidth, columnCount, minimumKeyWidth }));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [columnCount, minimumKeyWidth, row]);
  return fit;
}
