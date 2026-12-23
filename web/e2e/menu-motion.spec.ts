import { type Locator, type Page } from "@playwright/test";
import { expect, openApplication, openLocalShell, test } from "./support/environment";

// 開く動きのあいだ、メニューが大きさを変えず、ボタンの端にそろって出ることを確かめる。大きさを変えると跳ねて見え、
// 縮んでいるあいだに測った幅で置く場所を決めるので、ボタンの端からもずれる。

// メニューが画面の端からあける幅（useAnchoredMenu の viewportMargin）。
const viewportMargin = 8;

// holdMenuMotion は、メニューの開く動きを、始まったところで止める。
async function holdMenuMotion(page: Page) {
  await page.addInitScript(() => {
    window.addEventListener("animationstart", (event) => {
      const target = event.target as Element;
      if (target.getAttribute("role") !== "menu") return;
      for (const animation of target.getAnimations()) animation.pause();
    }, true);
  });
}

// widthsWhileOpening は、止めた開く動きを始まりから終わりまで少しずつ進め、写る幅を並べて返す。
function widthsWhileOpening(menu: Locator): Promise<number[]> {
  return menu.evaluate((element) => {
    const animations = element.getAnimations();
    if (animations.length === 0) throw new Error("the menu opens without a motion");
    const duration = Math.max(...animations.map((animation) => Number(animation.effect!.getComputedTiming().endTime)));
    const steps = 20;
    return Array.from({ length: steps }, (_, step) => {
      for (const animation of animations) animation.currentTime = (duration * step) / steps;
      return element.getBoundingClientRect().width;
    });
  });
}

for (const { layout, size } of [
  { layout: "PC", size: { width: 1280, height: 800 } },
  { layout: "スマホ", size: { width: 390, height: 844 } },
]) {
  test(`メニューは、大きさを変えずにボタンの右端にそろって開く（${layout}の組み方）`, async ({ page, installation }) => {
    await holdMenuMotion(page);
    await openApplication(page, installation);
    await openLocalShell(page);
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
}
