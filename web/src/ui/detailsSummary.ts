// summaryOf は、折りたたみ（<details>）の見出しを返す。見出しになるのは、直下の最初の <summary> だけである。
function summaryOf(details: Element): Element | undefined {
  return [...details.children].find((child) => child.tagName === "SUMMARY");
}

// isDetailsSummary は、要素が折りたたみの見出しかを返す。ブラウザは、tabindex が無くても見出しにフォーカスを入れる。
export function isDetailsSummary(element: Element): boolean {
  return element.parentElement?.tagName === "DETAILS" && summaryOf(element.parentElement) === element;
}

// isInsideClosedDetails は、要素が、閉じた折りたたみの中にあって出ていないかを返す。見出しとその中身は、閉じていても
// 出ている。
export function isInsideClosedDetails(element: Element): boolean {
  const details = element.parentElement?.closest("details:not([open])") ?? null;
  if (details === null) return false;
  return summaryOf(details)?.contains(element) !== true || isInsideClosedDetails(details);
}
