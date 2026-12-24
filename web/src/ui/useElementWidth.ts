import { useCallback, useLayoutEffect, useState, type RefCallback, type RefObject } from "react";

// observeWidth は、target の幅を report に伝え、大きさが変わるたびに測り直して伝える。返す関数でやめる。
function observeWidth(target: HTMLElement, report: (width: number) => void): () => void {
  const measure = () => report(target.getBoundingClientRect().width);
  measure();
  if (typeof ResizeObserver === "undefined") return () => undefined;
  const observer = new ResizeObserver(measure);
  observer.observe(target);
  return () => observer.disconnect();
}

// useElementWidth は、要素の幅（px、枠を含む）を返し、大きさが変わるたびに測り直す。
// 測る前と、表示されていないあいだは 0 を返す。描く前に測るので、測る前の幅で描いた画面は出ない。
export function useElementWidth(element: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);

  useLayoutEffect(() => element.current === null ? undefined : observeWidth(element.current, setWidth), [element]);

  return width;
}

// useAttachedElementWidth は、途中で置き直される要素の幅を、useElementWidth と同じに返す。attach を要素の ref に渡す。
// 要素が無いあいだは 0 を返す。
export function useAttachedElementWidth(): { width: number; attach: RefCallback<HTMLElement> } {
  const [width, setWidth] = useState(0);
  const attach = useCallback((target: HTMLElement | null) => {
    if (target === null) return undefined;
    const stop = observeWidth(target, setWidth);
    return () => {
      stop();
      setWidth(0);
    };
  }, []);
  return { width, attach };
}
