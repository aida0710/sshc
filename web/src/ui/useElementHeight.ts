import { useCallback, useLayoutEffect, useState, type RefCallback, type RefObject } from "react";

// observeHeight は、target の高さを report に伝え、大きさが変わるたびに測り直して伝える。返す関数でやめる。
function observeHeight(target: HTMLElement, report: (height: number) => void): () => void {
  const measure = () => report(target.getBoundingClientRect().height);
  measure();
  if (typeof ResizeObserver === "undefined") return () => undefined;
  const observer = new ResizeObserver(measure);
  observer.observe(target);
  return () => observer.disconnect();
}

// useElementHeight は、要素の高さ（px、枠を含む）を返し、大きさが変わるたびに測り直す。
// 測る前と、表示されていないあいだは 0 を返す。描く前に測るので、測る前の高さで描いた画面は出ない。
export function useElementHeight(element: RefObject<HTMLElement | null>): number {
  const [height, setHeight] = useState(0);

  useLayoutEffect(() => element.current === null ? undefined : observeHeight(element.current, setHeight), [element]);

  return height;
}

// useAttachedElementHeight は、途中で置き直される要素の高さを、useElementHeight と同じに返す。attach を要素の ref に渡す。
// 要素が無いあいだは 0 を返す。
export function useAttachedElementHeight(): { height: number; attach: RefCallback<HTMLElement> } {
  const [height, setHeight] = useState(0);
  const attach = useCallback((target: HTMLElement | null) => {
    if (target === null) return undefined;
    const stop = observeHeight(target, setHeight);
    return () => {
      stop();
      setHeight(0);
    };
  }, []);
  return { height, attach };
}
