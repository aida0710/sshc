import type { Page } from "@playwright/test";

// enlargeText は、Android の WebView が OS のフォントサイズに合わせてする拡大を真似る。ブラウザには同じ機能が無い。
// 文字と、px で書いた行の高さだけが大きくなり、部品の高さと余白は変わらない。呼んだときに出ている要素だけを拡大する。
// 画面が起動したときに測る拡大率（ui/systemTextScale.ts）も、その大きさにする。
export async function enlargeText(page: Page, factor: number): Promise<void> {
  await page.evaluate((factor) => {
    document.documentElement.style.setProperty("--system-text-scale", String(factor));
    // 親を拡大すると子の計算値も変わるので、先に全部の元の大きさを読む。
    const measured = [...document.querySelectorAll<HTMLElement>("body *")].map((element) => {
      const { fontSize, lineHeight } = getComputedStyle(element);
      return { element, fontSize: parseFloat(fontSize), lineHeight: parseFloat(lineHeight) };
    });
    for (const { element, fontSize, lineHeight } of measured) {
      element.style.fontSize = `${fontSize * factor}px`;
      if (!Number.isNaN(lineHeight)) element.style.lineHeight = `${lineHeight * factor}px`;
    }
  }, factor);
}
