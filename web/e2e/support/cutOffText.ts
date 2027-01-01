import type { Locator } from "@playwright/test";

// cutOffTexts は、element とその中で、枠からはみ出して見えなくなっている文を返す。
export async function cutOffTexts(element: Locator): Promise<string[]> {
  return element.evaluate((root) => [root, ...root.querySelectorAll("*")]
    .filter((part) => getComputedStyle(part).overflowX !== "visible" && part.scrollWidth > part.clientWidth)
    .map((part) => part.textContent ?? ""));
}
