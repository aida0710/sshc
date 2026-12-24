import { expect, openApplication, test } from "./support/environment";
import { waitForStillScreen } from "./support/screen";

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
