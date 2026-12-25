import { type Locator, type Page } from "@playwright/test";
import { expect, openApplication, openLocalShell, test } from "./support/environment";

// 開く動きのあいだ、メニューが大きさを変えないことと、PC の組み方でボタンの端にそろって出ることを確かめる。大きさを
// 変えると跳ねて見え、縮んでいるあいだに測った幅で置く場所を決めるので、ボタンの端からもずれる。

// メニューが画面の端からあける幅（useAnchoredMenu の viewportMargin）。
const viewportMargin = 8;

// holdMenuMotion は、メニューとシートの開く動きを、始まったところで止める。
async function holdMenuMotion(page: Page) {
  await page.addInitScript(() => {
    window.addEventListener("animationstart", (event) => {
      const target = event.target as Element;
      if (target.getAttribute("role") !== "menu" && target.getAttribute("role") !== "dialog") return;
      for (const animation of target.getAnimations()) animation.pause();
    }, true);
  });
}

// widthsWhileOpening は、止めた開く動きを始まりから終わりまで少しずつ進め、写る幅を並べて返す。
function widthsWhileOpening(opened: Locator): Promise<number[]> {
  return opened.evaluate((element) => {
    const animations = element.getAnimations();
    if (animations.length === 0) throw new Error("it opens without a motion");
    const duration = Math.max(...animations.map((animation) => Number(animation.effect!.getComputedTiming().endTime)));
    const steps = 20;
    return Array.from({ length: steps }, (_, step) => {
      for (const animation of animations) animation.currentTime = (duration * step) / steps;
      return element.getBoundingClientRect().width;
    });
  });
}

test("メニューは、大きさを変えずにボタンの右端にそろって開く（PC の組み方）", async ({ page, installation }) => {
  await holdMenuMotion(page);
  await openApplication(page, installation);
  await openLocalShell(page);
  const size = { width: 1280, height: 800 };
  await page.setViewportSize(size);

  const button = page.getByRole("button", { name: "More terminal actions" });
  await button.click();
  const menu = page.getByRole("menu", { name: "More terminal actions" });
  const laidOutWidth = await menu.evaluate((element) => (element as HTMLElement).offsetWidth);
  for (const width of await widthsWhileOpening(menu)) expect(width).toBeCloseTo(laidOutWidth, 1);

  await menu.evaluate((element) => { for (const animation of element.getAnimations()) animation.finish(); });
  const menuBounds = (await menu.boundingBox())!;
  const buttonBounds = (await button.boundingBox())!;
  const alignedRight = Math.min(buttonBounds.x + buttonBounds.width, size.width - viewportMargin);
  expect(menuBounds.x + menuBounds.width).toBeCloseTo(alignedRight, 0);
});

test("スマホの組み方のメニューは、シートの枠だけが動き、中のメニューは重ねて動かない", async ({ page, installation }) => {
  await holdMenuMotion(page);
  await openApplication(page, installation);
  await openLocalShell(page);
  await page.setViewportSize({ width: 390, height: 844 });

  await page.getByRole("button", { name: "More terminal actions" }).click();
  const sheet = page.getByRole("dialog", { name: "More terminal actions" });
  const laidOutWidth = await sheet.evaluate((element) => (element as HTMLElement).offsetWidth);
  for (const width of await widthsWhileOpening(sheet)) expect(width).toBeCloseTo(laidOutWidth, 1);
  expect(await sheet.getByRole("menu").evaluate((element) => element.getAnimations().length)).toBe(0);
});
