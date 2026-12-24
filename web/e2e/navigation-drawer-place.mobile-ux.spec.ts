import { expect, openApplication, test } from "./support/environment";
import { waitForStillScreen } from "./support/screen";
import { swipe } from "./support/touchSwipe";

// スマホで引き出すナビゲーションの、閉じているあいだの位置を確かめる。ファイル名の .mobile-ux で、スマホの組み方の
// project（playwright.config.ts の mobile）で動かす。

test("閉じたナビゲーションは、画面の左の端のすぐ外にあり、開く動きの始めから画面に入る", async ({ page, installation }) => {
  await openApplication(page, installation);
  const navigation = page.locator("[data-app-navigation]");
  await expect(navigation).toHaveAttribute("data-navigation-open", "false");
  await waitForStillScreen(page);

  // 右の端が画面の左の端（0）にあれば、開く動きは最初のコマから見える。それより左にあると、動きの前半が画面の外で進む。
  const rightEdge = await navigation.evaluate((panel) => panel.getBoundingClientRect().right);
  expect(rightEdge).toBe(0);
});

test("指で閉じたナビゲーションは、止まった時点で影を消し、画面の左の端に影を残さない", async ({ page, installation }) => {
  await openApplication(page, installation);
  const navigation = page.locator("[data-app-navigation]");
  await swipe(page, { x: 60, y: 360 }, { x: 300, y: 360 });
  await expect(navigation).toHaveAttribute("data-navigation-open", "true");
  await waitForStillScreen(page);

  await swipe(page, { x: 300, y: 360 }, { x: 60, y: 360 });
  // 指を離すと、ばねが残りを動かし、止まったら位置をスタイルシートに返す（inline の transform が消える）。そのコマで、
  // 画面の左の端のすぐ外にある板が、影を画面の中へ落としていないことを確かめる。
  const shadowAtRest = await navigation.evaluate((panel: HTMLElement) => new Promise<string>((resolve) => {
    const look = () => {
      if (panel.dataset.navigationOpen === "false" && panel.style.transform === "") resolve(getComputedStyle(panel).boxShadow);
      else requestAnimationFrame(look);
    };
    look();
  }));
  expect(shadowAtRest).toBe("none");
});
