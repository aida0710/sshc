import { isInsideClosedDetails } from "./detailsSummary";

// isElementVisible は、要素が画面に出ていて、操作できるかを返す。隠した区画やページの中の要素は、DOM にあっても出て
// いない。大きさでは判定しない。中身の無い枠も、出ていれば数えるためである。
export function isElementVisible(element: Element): boolean {
  if (element.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
  // 閉じた折りたたみの中身は、計算済みのスタイルでは出ているのと見分けられない。
  if (isInsideClosedDetails(element)) return false;
  for (let node: Element | null = element; node; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden") return false;
  }
  return true;
}
