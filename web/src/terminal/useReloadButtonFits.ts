import { useLayoutEffect, useRef, useState, type RefObject } from "react";

// NameRoom は、ヘッダーの中の、名前の文字（name）と、名前が取った残りの幅を占める部分（rest。行き先とバッジの入れ物）である。
export type NameRoom = { name: RefObject<HTMLSpanElement | null>; rest: RefObject<HTMLDivElement | null> };

// roundingSlack は、ボタンを戻すときに余分に求める幅（px）である。ブラウザが答える幅は整数に丸めてあるので、ちょうど
// 入る幅で戻すと名前がまた切れ、出すのと外すのを繰り返しうる。
const roundingSlack = 1;

// pixelsIn は、計算済みのスタイルの長さ（「9px」）を数にする。長さでない値（「normal」「auto」）は 0 にする。
function pixelsIn(computedLength: string): number {
  const pixels = Number.parseFloat(computedLength);
  return Number.isNaN(pixels) ? 0 : pixels;
}

// spaceTakenBy は、ヘッダーに並ぶボタンが占める幅を、隣との間も含めて返す。
function spaceTakenBy(button: HTMLElement): number {
  return button.offsetWidth + (button.parentElement === null ? 0 : pixelsIn(getComputedStyle(button.parentElement).columnGap));
}

// spareWidthIn は、名前が取った残りのうち、ボタンに回せる幅を返す。名前を縮めてでも行き先に残す幅（min-width。
// TerminalHeader の keptDestinationWidth）は空きに数えない。数えると、ボタンを戻すたびに名前が切れ、出し入れを繰り返す。
function spareWidthIn(restOfRow: HTMLElement): number {
  return restOfRow.clientWidth - pixelsIn(getComputedStyle(restOfRow).minWidth);
}

// useReloadButtonFits は、［ターミナルを再読み込み］のボタンをターミナルのヘッダーに出しても、セッションの名前が全部見えるかを
// 測る。見えないなら fits が false になる。分割したペインや長い名前では、ボタン1つの幅で接続名が切れるためである。
// offered は、ほかの条件ではボタンを出してよいか。title は今の名前で、幅が変わらないまま文字だけ変わったときも測り直す。
export function useReloadButtonFits({ offered, title }: { offered: boolean; title: string }): {
  fits: boolean;
  room: NameRoom;
  button: RefObject<HTMLButtonElement | null>;
} {
  const name = useRef<HTMLSpanElement>(null);
  const rest = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  // buttonSpace は、最後にボタンを出していたときに、ボタンが占めていた幅である。外したあとに、戻せるかを決めるのに使う。
  const buttonSpace = useRef(0);
  const [fits, setFits] = useState(true);

  useLayoutEffect(() => {
    const nameText = name.current;
    const restOfRow = rest.current;
    if (!offered || nameText === null || restOfRow === null) return;
    const measure = () => {
      // 隠れているターミナルは幅が 0 で、測れない。見えていたときの答えを残す。
      if (nameText.clientWidth === 0) return;
      const nameIsCut = nameText.scrollWidth > nameText.clientWidth;
      if (!fits) {
        if (!nameIsCut && spareWidthIn(restOfRow) >= buttonSpace.current + roundingSlack) setFits(true);
        return;
      }
      if (button.current !== null) buttonSpace.current = spaceTakenBy(button.current);
      if (nameIsCut) setFits(false);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(nameText);
    observer.observe(restOfRow);
    return () => observer.disconnect();
  }, [fits, offered, title]);

  return { fits, room: { name, rest }, button };
}
