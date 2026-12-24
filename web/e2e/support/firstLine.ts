import type { Locator } from "@playwright/test";

// firstLineOf は、文の1行目の場所を返す。箱ではなく文字の場所なので、箱の高さや折り返しに左右されない。
export function firstLineOf(text: Locator): Promise<{ left: number; middle: number }> {
  return text.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const line = range.getClientRects()[0]!;
    return { left: line.left, middle: line.top + line.height / 2 };
  });
}
