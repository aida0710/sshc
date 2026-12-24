import type { Browser, Page } from "@playwright/test";
import { expect, openApplication, test } from "./support/environment";
import { waitForStillScreen } from "./support/screen";
import { swipeInSteps } from "./support/touchSwipe";

// スマホで引き出すナビゲーションを指で動かしているあいだの、描き直しを確かめる。ファイル名の .mobile-ux で、スマホの
// 組み方の project（playwright.config.ts の mobile）で動かす。

// fingerMoves は、指を動かす回数。1回ごとに画面が描くのを待つので、動くたびに描き直していれば、描き直しはこの数以上になる。
// 開いた直後の画面がまだ描いている分（数回）が混ざっても、動くたびの描き直しと見分けられる数にする。
const fingerMoves = 40;

function nextFrame(page: Page): Promise<void> {
  return page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

// paintsDuring は、action のあいだにブラウザが要素を描き直した回数（トレースの Paint）を返す。位置や不透明度だけを
// 変えて、描いてあるものを動かす分は数えない。
async function paintsDuring({ browser, page }: { browser: Browser; page: Page }, action: () => Promise<void>): Promise<number> {
  await browser.startTracing(page, { categories: ["devtools.timeline"] });
  await action();
  const trace = JSON.parse((await browser.stopTracing()).toString("utf8")) as { traceEvents: { name: string }[] };
  return trace.traceEvents.filter((event) => event.name === "Paint").length;
}

test("指でナビゲーションを引き出しているあいだ、指が動くたびに画面を描き直さない", async ({ page, installation, browser }) => {
  await openApplication(page, installation);
  const navigation = page.locator("[data-app-navigation]");
  // Home が接続先を読み込んで描き終えてから数える。
  await page.waitForLoadState("networkidle");
  await waitForStillScreen(page);

  const paints = await paintsDuring({ browser, page }, () =>
    swipeInSteps(page, { from: { x: 60, y: 360 }, to: { x: 300, y: 360 }, steps: fingerMoves, afterEachMove: () => nextFrame(page) }));

  await expect(navigation).toHaveAttribute("data-navigation-open", "true");
  expect(paints).toBeLessThan(fingerMoves);
});
