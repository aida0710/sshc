import type { Locator, Page } from "@playwright/test";
import { expect, openApplication, openLocalShell, openSection, test, type Installation } from "./support/environment";
import { boxOf } from "./support/box";
import { cutOffTexts } from "./support/cutOffText";
import { serveDroppableTerminal } from "./support/droppableTerminal";
import { drawnRows } from "./support/terminal";
import { fixTouchMode } from "./support/touchMode";
import { swipe } from "./support/touchSwipe";

// スマホの組み方で浮かべる知らせ（ui/FloatNotice.tsx）の置き場所と、指で払って消す動きを確かめる。ファイル名の
// .mobile-ux で、スマホの組み方の project（playwright.config.ts の mobile）で動かす。

const navigation = (page: Page) => page.locator("[data-app-navigation]");
const connectionNotice = (page: Page) => page.locator("[data-offline-pill]");
const deletionNotice = (page: Page) => page.locator("[data-deletion-undo-toast]");
const closedSessionNotice = (page: Page) => page.locator("[data-closed-session-toast]");
const shortNotice = (page: Page) => page.locator("[data-placement]").filter({ hasText: /Output came faster than this window could draw it/ });

// swipedAwayWithinMs は、払った知らせが消えるまでの上限である。短い知らせが時間で消える長さ（2.5秒）より短くして、
// 払って消えたことを、時間で消えたことと見分ける。
const swipedAwayWithinMs = 1_500;

async function openTerminal(page: Page): Promise<Locator> {
  await openSection(page, "Terminal");
  const terminal = page.getByRole("region", { name: "Terminal for pelican" });
  await expect(terminal).toContainText("pelican $");
  return terminal;
}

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

// showShortNotice は、つながり直したときに、出力をスキップしたことを言う短い知らせを出す。
async function showShortNotice(page: Page, installation: Installation): Promise<Locator> {
  const link = await serveDroppableTerminal(page, { alias: "pelican", skipsOutputOnReattach: true });
  await openApplication(page, installation);
  const terminal = await openTerminal(page);
  link.drop();
  await expect(shortNotice(page)).toBeVisible();
  return terminal;
}

// openNavigation は、上のバーのボタンでナビゲーションを引き出す。
async function openNavigation(page: Page) {
  await page.getByRole("button", { name: "Navigation", exact: true }).first().tap();
}

// closeSession は、セッションを1つ開いて閉じ、［取り消す］の付いた知らせを出す。
async function closeSession(page: Page, installation: Installation) {
  await openApplication(page, installation);
  await openNavigation(page);
  await openLocalShell(page);
  await expect(drawnRows(page)).toContainText(/[$#%>]/, { timeout: 20_000 });
  await openNavigation(page);
  await page.getByRole("navigation", { name: "Primary" }).getByRole("button", { name: /^Close / }).first().click({ modifiers: ["Shift"] });
  await expect(closedSessionNotice(page)).toBeVisible();
}

test("つながり直したときの短い知らせは、接続の知らせと重ならず、ターミナルの下のほうに全部見える", async ({ page, installation }) => {
  const terminal = await showShortNotice(page, installation);

  const area = await boxOf(terminal.locator("[data-terminal-host]"));
  const notice = await boxOf(shortNotice(page));
  const connection = await boxOf(connectionNotice(page));

  expect(notice.x).toBeGreaterThanOrEqual(area.x);
  expect(notice.x + notice.width).toBeLessThanOrEqual(area.x + area.width);
  expect(notice.y).toBeGreaterThan(area.y + area.height / 2);
  expect(notice.y + notice.height).toBeLessThanOrEqual(connection.y);
});

for (const { way, by } of [
  { way: "右", by: { across: 200 } },
  { way: "左", by: { across: -200 } },
  { way: "下", by: { down: 120 } },
]) {
  test(`短い知らせは、${way}へ払うと消え、ナビゲーションは開かない`, async ({ page, installation }) => {
    await showShortNotice(page, installation);

    await swipeNotice(page, shortNotice(page), by);

    await expect(shortNotice(page)).toHaveCount(0, { timeout: swipedAwayWithinMs });
    await expect(navigation(page)).not.toHaveAttribute("data-navigation-open", "true");
  });
}

test("［取り消す］の上から払っても、閉じたセッションは戻らない", async ({ page, installation }) => {
  await closeSession(page, installation);
  await waitForArrival(closedSessionNotice(page));
  const undo = await boxOf(closedSessionNotice(page).getByRole("button", { name: "Undo", exact: true }));
  const from = { x: undo.x + undo.width / 2, y: undo.y + undo.height / 2 };

  await swipe(page, from, { x: from.x - 200, y: from.y });

  await expect(closedSessionNotice(page)).toHaveCount(0, { timeout: swipedAwayWithinMs });
  await expect(page.getByRole("region", { name: /^Terminal for / })).toHaveCount(0);
});

test("空白の無い長い名前の接続先を削除すると、知らせに名前が最後まで見える", async ({ page, installation }) => {
  const name = "pelican_production_kubernetes_node_pool_standby_replica_west_002";
  await installation.write("conf.d/20-pelican.conf", `Host ${name}\n\tHostName 203.0.113.40\n\tUser ops\n`);
  await openApplication(page, installation);
  await page.getByRole("navigation", { name: "Quick navigation" }).getByRole("link", { name: "Connections", exact: true }).tap();
  await page.getByRole("button", { name, exact: true }).tap();
  await page.getByRole("button", { name: "Actions for this connection" }).tap();
  await page.getByRole("menuitem", { name: "Delete…" }).tap();
  await page.getByRole("button", { name: "Delete it", exact: true }).tap();

  await expect(deletionNotice(page)).toContainText(`Deleted ${name}.`);
  expect(await cutOffTexts(deletionNotice(page))).toEqual([]);
});

test("切れたターミナルの知らせは、下へ払っても消えない", async ({ page, installation }) => {
  const link = await serveDroppableTerminal(page, { alias: "pelican" });
  await openApplication(page, installation);
  await openTerminal(page);
  link.refuseLink();
  link.drop();
  await expect(connectionNotice(page)).toContainText("Connection dropped");
  await waitForArrival(connectionNotice(page));
  const before = await boxOf(connectionNotice(page));

  await swipeNotice(page, connectionNotice(page), { down: 120 });

  await expect(connectionNotice(page)).toBeVisible();
  expect((await boxOf(connectionNotice(page))).y).toBeCloseTo(before.y, 0);
});

test("タッチ操作をマウスに固定すると、払っても知らせは付いてこない", async ({ page, installation }) => {
  const link = await serveDroppableTerminal(page, { alias: "pelican", skipsOutputOnReattach: true });
  await openApplication(page, installation);
  const terminal = await openTerminal(page);
  await fixTouchMode(terminal, "Use by mouse");
  link.drop();
  await expect(shortNotice(page)).toBeVisible();

  await swipeNotice(page, shortNotice(page), { down: 120 });

  await expect(shortNotice(page)).toBeVisible();
  expect(await shortNotice(page).evaluate((element) => getComputedStyle(element).transform)).toBe("none");
});
