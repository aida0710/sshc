import type { Locator } from "@playwright/test";

// separatorsWithoutBothSides は、container の中で見えている区切りの「·」のうち、同じ行の左右のどちらかに文が無いものの
// 数を返す。枠の外に切り取られて見えない区切りは数えない。
export function separatorsWithoutBothSides(container: Locator): Promise<number> {
  return container.evaluate((root) => {
    const separators = [...root.querySelectorAll("[aria-hidden='true']")].filter((element) => element.textContent === "·");
    const texts = [...root.querySelectorAll("span, time")].filter((element) => element.closest("[aria-hidden='true']") === null && element.textContent !== "")
      .map((element) => element.getBoundingClientRect());
    return separators.filter((separator) => {
      const box = separator.getBoundingClientRect();
      const center = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
      if (document.elementFromPoint(center.x, center.y) !== separator) return false;
      const sameLine = texts.filter((text) => text.top <= center.y && center.y <= text.bottom);
      return !sameLine.some((text) => text.right <= center.x) || !sameLine.some((text) => text.left >= center.x);
    }).length;
  });
}
