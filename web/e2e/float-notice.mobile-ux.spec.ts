import type { Locator, Page } from "@playwright/test";
import { expect, openApplication, openSection, test, type Installation } from "./support/environment";
import { boxOf } from "./support/box";
import { serveDroppableTerminal } from "./support/droppableTerminal";
import { fixTouchMode } from "./support/touchMode";
import { swipe } from "./support/touchSwipe";

// スマホの組み方で浮かべる知らせ（ui/FloatNotice.tsx）の置き場所と、指で払って消す動きを確かめる。ファイル名の
// .mobile-ux で、スマホの組み方の project（playwright.config.ts の mobile）で動かす。

const shortNotice = (page: Page) => page.getByText(/while the terminal link was offline/);

async function openTerminal(page: Page): Promise<Locator> {
  await openSection(page, "Terminal");
  const terminal = page.getByRole("region", { name: "Terminal for pelican" });
  await expect(terminal).toContainText("pelican $");
  return terminal;
}

test("つながり直したときの短い知らせは、接続の知らせと重ならず、ターミナルの下のほうに全部見える", async ({ page, installation }) => {
  const link = await serveDroppableTerminal(page, { alias: "pelican", losesOutputWhileDropped: true });
  await openApplication(page, installation);
  const terminal = await openTerminal(page);

  link.drop();
  await expect(shortNotice(page)).toBeVisible();
  const area = await boxOf(terminal.locator("[data-terminal-host]"));
  const notice = await boxOf(page.locator("[data-placement]").filter({ has: shortNotice(page) }));
  const connection = await boxOf(terminal.locator("[data-offline-notice]"));

  expect(notice.x).toBeGreaterThanOrEqual(area.x);
  expect(notice.x + notice.width).toBeLessThanOrEqual(area.x + area.width);
  expect(notice.y).toBeGreaterThan(area.y + area.height / 2);
  expect(notice.y + notice.height).toBeLessThanOrEqual(connection.y);
});

const navigation = (page: Page) => page.locator("[data-app-navigation]");
const connectionNotice = (page: Page) => page.locator("[data-offline-notice]");

// waitForArrival は、知らせの出る動きが終わるのを待つ。動いている途中で測ると、指を置く所がずれる。
async function waitForArrival(notice: Locator) {
  await notice.evaluate((element) => Promise.all(element.getAnimations().map((motion) => motion.finished)));
}

// swipeNotice は、知らせの文の上に指を置き、across・down だけ動かして離す。
async function swipeNotice(page: Page, notice: Locator, { across = 0, down = 0 }: { across?: number; down?: number }) {
  await waitForArrival(notice);
  const box = await boxOf(notice);
  const from = { x: box.x + 60, y: box.y + box.height / 2 };
  await swipe(page, from, { x: from.x + across, y: from.y + down });
}

// showDroppedConnection は、アプリを開き、つなぎ直せないままの切断の知らせを出す。
async function showDroppedConnection(page: Page, installation: Installation): Promise<Locator> {
  const link = await serveDroppableTerminal(page, { alias: "pelican" });
  await openApplication(page, installation);
  const terminal = await openTerminal(page);
  link.refuseLink();
  link.drop();
  await expect(connectionNotice(page)).toContainText("Connection dropped");
  return terminal;
}

// leaveTerminal は、Home へ移る。スマホのターミナルでは、ナビゲーションを開いて移る。
async function leaveTerminal(page: Page) {
  await page.getByRole("button", { name: "Navigation", exact: true }).first().tap();
  await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Home", exact: true }).tap();
  await expect(page.getByRole("heading", { name: "Home", exact: true })).toBeVisible();
}

for (const { way, by } of [
  { way: "右", by: { across: 200 } },
  { way: "左", by: { across: -200 } },
  { way: "下", by: { down: 120 } },
]) {
  test(`切れたターミナルの知らせは、${way}へ払うと隠れ、ナビゲーションは開かず、ターミナルは薄いままになる`, async ({ page, installation }) => {
    const terminal = await showDroppedConnection(page, installation);

    await swipeNotice(page, connectionNotice(page), by);

    await expect(connectionNotice(page)).toHaveCount(0);
    await expect(navigation(page)).not.toHaveAttribute("data-navigation-open", "true");
    await expect(terminal.locator("[data-terminal-host]")).toHaveAttribute("data-offline", "");
  });
}

test("払って隠した知らせは、ターミナルを離れて戻ると、また出る", async ({ page, installation }) => {
  await showDroppedConnection(page, installation);
  await swipeNotice(page, connectionNotice(page), { across: 200 });
  await expect(connectionNotice(page)).toHaveCount(0);

  await leaveTerminal(page);
  await openTerminal(page);

  await expect(connectionNotice(page)).toBeVisible();
});

test("離れているあいだにつながり直した知らせは、そのあいだに消え、戻ったときには出ない", async ({ page, installation }) => {
  const link = await serveDroppableTerminal(page, { alias: "pelican" });
  await openApplication(page, installation);
  await openTerminal(page);
  await leaveTerminal(page);

  link.drop();
  await expect(page.locator("[data-offline-notice=restored]")).toBeAttached();
  await expect(connectionNotice(page)).toHaveCount(0);

  await openTerminal(page);
  await expect(connectionNotice(page)).toHaveCount(0);
});

test("［停止］の上から払っても、再試行は止まらない", async ({ page, installation }) => {
  await showDroppedConnection(page, installation);
  await waitForArrival(connectionNotice(page));
  const stop = await boxOf(connectionNotice(page).getByRole("button", { name: "Stop", exact: true }));
  const from = { x: stop.x + stop.width / 2, y: stop.y + stop.height / 2 };
  await swipe(page, from, { x: from.x - 200, y: from.y });
  await expect(connectionNotice(page)).toHaveCount(0);

  await leaveTerminal(page);
  await openTerminal(page);
  await expect(connectionNotice(page)).not.toContainText("Retrying stopped");
});

test("タッチ操作をマウスに固定すると、払っても知らせは消えない", async ({ page, installation }) => {
  const link = await serveDroppableTerminal(page, { alias: "pelican" });
  await openApplication(page, installation);
  const terminal = await openTerminal(page);
  await fixTouchMode(terminal, "Use by mouse");
  link.refuseLink();
  link.drop();
  await expect(connectionNotice(page)).toContainText("Connection dropped");

  await swipeNotice(page, connectionNotice(page), { down: 120 });

  await expect(connectionNotice(page)).toBeVisible();
});

test("ボタンのある知らせも、無い短い知らせも、同じ高さと角丸で出る", async ({ page, installation }) => {
  const link = await serveDroppableTerminal(page, { alias: "pelican", losesOutputWhileDropped: true });
  await openApplication(page, installation);
  await openTerminal(page);
  const shapeOf = (notice: Locator) => notice.evaluate((element) => {
    const { borderRadius, paddingLeft, paddingRight, minHeight, maxWidth } = getComputedStyle(element);
    return { borderRadius, paddingLeft, paddingRight, minHeight, maxWidth };
  });
  link.drop();
  await expect(shortNotice(page)).toBeVisible();
  const short = await shapeOf(page.locator("[data-placement]").filter({ has: shortNotice(page) }));
  await expect(connectionNotice(page)).toHaveCount(0, { timeout: 10_000 });

  link.refuseLink();
  link.drop();
  await expect(connectionNotice(page)).toContainText("Connection dropped");
  expect(await shapeOf(connectionNotice(page))).toEqual(short);
});
