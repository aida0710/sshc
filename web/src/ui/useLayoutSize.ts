import { useLayoutEffect, useState, type RefObject } from "react";

// useLayoutSize は、要素の配置の大きさ（px）を返し、大きさが変わるたびに測り直す。測る前と、表示されていない
// あいだは、幅も高さも 0 を返す。描く前に測るので、測る前の大きさで描いた画面は出ない。
//
// useElementWidth と useElementHeight が返すのは画面に写る大きさで、親が transform で拡大・縮小されている
// あいだは変わる。こちらは transform に左右されないので、開く動きの途中で置かれた部品でも、大きさを誤らない。
export function useLayoutSize(element: RefObject<HTMLElement | null>): { width: number; height: number } {
  const [size, setSize] = useState({ width: 0, height: 0 });

  useLayoutEffect(() => {
    const target = element.current;
    if (target === null) return;
    const measure = () => {
      const style = getComputedStyle(target);
      // 表示されていない要素と、配置をしない jsdom は、px の大きさを答えない。
      const width = Number.parseFloat(style.width) || 0;
      const height = Number.parseFloat(style.height) || 0;
      setSize((current) => (current.width === width && current.height === height ? current : { width, height }));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(target);
    return () => observer.disconnect();
  }, [element]);

  return size;
}
