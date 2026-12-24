import type { KeyboardEvent } from "react";
import { isImeComposing } from "./imeComposition";

// navigateResultsFromKeyboard は、検索欄にフォーカスを置いたまま、矢印の上下で結果を選び、Enter で決める。
// 入力欄には、選んでいる結果を aria-activedescendant で指す。selected が -1 なら何も選んでいない。
export function navigateResultsFromKeyboard(
  event: KeyboardEvent<HTMLInputElement>,
  { count, selected, onSelect, onChoose }: {
    count: number;
    selected: number;
    onSelect: (index: number) => void;
    onChoose: (index: number) => void;
  },
) {
  if (isImeComposing(event) || count === 0) return;
  switch (event.key) {
    case "ArrowDown":
      event.preventDefault();
      onSelect((selected + 1) % count);
      break;
    case "ArrowUp":
      event.preventDefault();
      onSelect(selected <= 0 ? count - 1 : selected - 1);
      break;
    case "Enter":
      event.preventDefault();
      onChoose(selected);
      break;
  }
}

// revealResult は、選んだ結果が見える所に入るまで一覧をスクロールする。coveredTop は、一覧の上端に張り付いて結果を
// 覆う部分の高さである。
export function revealResult(id: string, coveredTop = 0) {
  const result = document.getElementById(id);
  if (result === null) return;
  result.style.scrollMarginTop = `${coveredTop}px`;
  result.scrollIntoView?.({ block: "nearest" });
}
