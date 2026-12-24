import { useLayoutEffect, type RefObject } from "react";

// 欄は、文に合わせてこの行数まで伸び、その先は欄の中でスクロールする。上のターミナルに、画面の大半を残すためである。
const maximumComposerLines = 4;

// useComposerHeight は、スマホの入力欄 field の高さを、中の文 text（空のときは、欄に出す案内）に合わせる。CSS の
// field-sizing は、まだ全部のスマホのブラウザには無い。shown は、この欄を出しているか（パスワードの欄に替えていないか）。
// 折り返しは幅で変わるので、幅が変わったときも合わせ直す。ほかの画面の後ろで組み立てた欄は幅が 0 で測れず、見えた
// ときに幅が付く。
export function useComposerHeight({ field, text, shown }: {
  field: RefObject<HTMLTextAreaElement | null>;
  text: string;
  shown: boolean;
}): void {
  useLayoutEffect(() => {
    const element = field.current;
    if (element === null || !shown) return;
    // 合わせると高さが変わり、ResizeObserver がまた知らせる。幅が同じなら合わせ直さない。
    let fittedWidth = 0;
    const fit = () => {
      const width = element.clientWidth;
      if (width === 0 || width === fittedWidth) return;
      fittedWidth = width;
      const style = getComputedStyle(element);
      const lineHeight = Number.parseFloat(style.lineHeight);
      const padding = Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom);
      element.style.height = "auto";
      const tallest = Number.isFinite(lineHeight) ? maximumComposerLines * lineHeight + padding : Number.POSITIVE_INFINITY;
      element.style.height = `${Math.min(element.scrollHeight, tallest)}px`;
    };
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => observer.disconnect();
  }, [field, shown, text]);
}
