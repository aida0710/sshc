import type { Locator, Page } from "@playwright/test";
import { expect, openApplication, test } from "./support/environment";

// スマホの組み方では、「…」のメニューが画面の下から出るシートで開くことを、指の操作で確かめる。ファイル名の
// .mobile-ux で、スマホの組み方の project（playwright.config.ts の mobile）で動かす。

// menuItemHeight は、シートの項目の高さの下限（menuStyle.ts の menuSheetItems）。
const menuItemHeight = 48;

// recordConnections は、セッションを作る要求を記録し、エンジンへは届けない。
async function recordConnections(page: Page) {
  const requested: unknown[] = [];
  await page.route("**/api/v1/terminal/sessions", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    requested.push(route.request().postDataJSON());
    await route.abort("failed");
  });
  return requested;
}

// settledBox は、出る動きが終わったあとの場所を返す。
async function settledBox(target: Locator) {
  await target.evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)));
  return (await target.boundingBox())!;
}

test("接続先の「…」は、画面の下に、名前と指で押せる高さの項目を並べて開く", async ({ page, installation }) => {
  await openApplication(page, installation);
  await page.getByRole("button", { name: "Actions for nas", exact: true }).tap();

  const sheet = page.getByRole("dialog", { name: "Actions for nas" });
  const box = await settledBox(sheet);
  const viewport = page.viewportSize()!;
  expect(box.y + box.height).toBeGreaterThan(viewport.height - 40);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
  expect(box.width).toBeGreaterThan(viewport.width - 40);
  await expect(sheet.getByRole("heading", { name: "Actions for nas" })).toBeVisible();
  for (const item of await sheet.getByRole("menuitem").all()) {
    expect((await item.boundingBox())!.height).toBeGreaterThanOrEqual(menuItemHeight);
  }
});

test("シートの外を押すと、後ろのカードには触れずに閉じる", async ({ page, installation }) => {
  const requested = await recordConnections(page);
  await openApplication(page, installation);
  const card = page.getByRole("list", { name: "Available connections" }).getByRole("button", { name: /^Connect to bastion\./ });
  const cardBox = (await card.boundingBox())!;
  await page.getByRole("button", { name: "Actions for nas", exact: true }).tap();
  const sheet = page.getByRole("dialog", { name: "Actions for nas" });
  const sheetBox = await settledBox(sheet);
  const point = { x: cardBox.x + cardBox.width / 2, y: cardBox.y + cardBox.height / 2 };
  expect(point.y).toBeLessThan(sheetBox.y);

  await page.touchscreen.tap(point.x, point.y);
  await expect(sheet).toHaveCount(0);
  // 閉じたあとに同じカードを押すと、この1回だけがつなぐ。先の1回が届いていれば2回になる。
  await card.tap();
  await expect.poll(() => requested.length).toBeGreaterThan(0);
  expect(requested).toHaveLength(1);
});

test("引き出したナビゲーションから開いたシートを閉じても、ナビゲーションは開いたままになる", async ({ page, installation }) => {
  await openApplication(page, installation);
  await page.getByRole("button", { name: "Navigation", exact: true }).first().tap();
  const navigation = page.getByRole("navigation", { name: "Primary" });
  await navigation.getByRole("button", { name: "New workspace" }).tap();
  await page.getByRole("textbox", { name: "Workspace name" }).fill("mirage");
  await page.getByRole("button", { name: "Create", exact: true }).tap();

  await navigation.getByRole("button", { name: "Workspace actions for mirage" }).tap();
  const sheet = page.getByRole("dialog", { name: "Workspace actions for mirage" });
  await sheet.getByRole("button", { name: "Close", exact: true }).tap();
  await expect(sheet).toHaveCount(0);
  await expect(navigation.getByRole("button", { name: "Workspace actions for mirage" })).toBeInViewport();
});
