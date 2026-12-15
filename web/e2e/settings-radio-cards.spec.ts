import type { Page } from "@playwright/test";
import { expect, openApplication, test } from "./support/environment";

const phone = { width: 390, height: 780 };

// scrolledClippingBoxes は、はみ出しを隠すだけの箱のうち、中身が動いてしまったもの。ユーザーは元の位置へ戻せない。
function scrolledClippingBoxes(page: Page) {
  return page.evaluate(() => [...document.querySelectorAll("*")]
    .filter((element) => element.scrollTop !== 0 && getComputedStyle(element).overflowY === "hidden")
    .map((element) => element.className));
}

for (const { path, group } of [
  { path: "/settings/terminal", group: "Colour scheme" },
  { path: "/settings/appearance", group: "Accent colour" },
]) {
  test(`スマホで${group}の最後の選択肢を選んでも、設定の画面は消えずに残る`, async ({ page, installation }) => {
    await page.setViewportSize(phone);
    await openApplication(page, installation);
    await page.goto(new URL(path, page.url()).href);
    const choices = page.getByRole("radiogroup", { name: group, exact: true });
    const last = choices.locator("label").last();
    await last.click();
    await expect(choices.getByRole("radio").last()).toBeChecked();
    await expect(last).toBeInViewport();
    expect(await scrolledClippingBoxes(page)).toEqual([]);
  });
}
