import { useLayoutEffect, useRef, type RefObject } from "react";

// スマホの組み方の上のバー（ページの見出し、ターミナルの上のバー）の高さを入れる CSS の変数。index.css の
// --phone-top-bar-bottom が読み、上のバーのすぐ下に出すもの（浮かべる知らせ、詳細）の位置を決める。
const phoneTopBarHeightProperty = "--phone-top-bar-height";

// usePhoneTopBarHeight は、返す ref を付けた上のバーの高さを測り、文書の根元に置く。ターミナルの上のバーは、OS の
// フォントサイズを大きくすると伸びるので、決まった高さを空けるだけでは、下に出すものがバーに重なる。measured を false に
// しているあいだは測らない（PC の組み方のターミナルの見出しは、上のバーではない）。
// 上のバーは一度に1つしか出ない。隠れているバー（裏に残したターミナル、キーボードを出しているあいだと PC の組み方の
// ページの見出し）は高さが 0 なので、出ているバーが入れた値を書き換えない。
export function usePhoneTopBarHeight<Bar extends HTMLElement>({ measured = true }: { measured?: boolean } = {}): RefObject<Bar | null> {
  const bar = useRef<Bar>(null);
  useLayoutEffect(() => {
    const element = bar.current;
    if (!measured || element === null || typeof ResizeObserver === "undefined") return;
    const publish = () => {
      if (element.offsetHeight === 0) return;
      document.documentElement.style.setProperty(phoneTopBarHeightProperty, `${element.offsetHeight}px`);
    };
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(element);
    return () => observer.disconnect();
  }, [measured]);
  return bar;
}
