import type { Page } from "@playwright/test";
import { expect, openApplication, test } from "./support/environment";
import { drawnRows } from "./support/terminal";

// スマホのセッションの全体表示。ターミナルの上のバーの名前を押すと、開いているセッションの縮小画面が並ぶ。
// ファイル名の .mobile-ux で、スマホの組み方の project（playwright.config.ts の mobile）で動かす。

async function openShellFromNavigation(page: Page) {
  await page.getByRole("button", { name: "Navigation", exact: true }).first().tap();
  await page.getByRole("navigation", { name: "Primary" }).getByRole("button", { name: "New session", exact: true }).tap();
  const dialog = page.getByRole("dialog", { name: "New session" });
  await dialog.getByRole("button", { name: /^Local shell, localhost/ }).tap();
  await expect(dialog).toBeHidden();
  await expect(drawnRows(page).filter({ visible: true })).toContainText(/[$#%>]/, { timeout: 20_000 });
}

// say は、出ているシェルで echo を打ち、出力が描かれるのを待つ。シェルの echo は、打った行と出力の2か所に字が出る
// ので、出力だけに出る形（数の計算）にする。
async function say(page: Page, word: string) {
  const screenBox = (await drawnRows(page).filter({ visible: true }).boundingBox())!;
  await page.touchscreen.tap(screenBox.x + screenBox.width / 2, screenBox.y + screenBox.height / 2);
  // バックグラウンドで保持しているセッションの入力欄も数えられるので、見えているものを使う。
  await page.getByLabel("Text to send to the terminal", { exact: true }).filter({ visible: true }).fill(`echo ${word}-$((40+2))`);
  await page.getByRole("button", { name: "Send", exact: true }).filter({ visible: true }).tap();
  await expect(drawnRows(page).filter({ visible: true })).toContainText(`${word}-42`, { timeout: 15_000 });
}

function overview(page: Page) {
  return page.getByRole("dialog", { name: "Sessions" });
}

function tile(page: Page, text: string) {
  return overview(page).locator("[data-session-overview-tile]").filter({ has: page.locator("[data-screen-preview]", { hasText: text }) });
}

// watchFlights は、全体表示の中で縮小画面を動かした向き（in・out）と、置いた直後に動き始めていたか（moving・still）
// を、出た順に記録し始める。動き始めの形が一度描かれないと、置いた所で止まったまま消える。
async function watchFlights(page: Page) {
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { overviewFlights: string[] }).overviewFlights = seen;
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (!(node instanceof HTMLElement) || node.dataset.sessionOverviewFlight === undefined) continue;
          seen.push(`${node.dataset.sessionOverviewFlight} ${node.getAnimations().length > 0 ? "moving" : "still"}`);
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
}

function flightsSeen(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { overviewFlights: string[] }).overviewFlights);
}

test("上のバーの名前を押すと、セッションの最後の画面が並び、押したセッションへ広がって移る", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openShellFromNavigation(page);
  await say(page, "pelican");
  await openShellFromNavigation(page);
  await say(page, "dunlin");
  await watchFlights(page);

  await page.getByRole("button", { name: /show all sessions$/ }).tap();
  await expect(overview(page).locator("[data-session-overview-tile]")).toHaveCount(2);
  // 出ていたセッションのタイルに印が付き、どちらのタイルにも最後の画面が出る。
  await expect(tile(page, "dunlin-42").getByRole("button")).toHaveAttribute("aria-current", "true");
  await expect(tile(page, "pelican-42")).toHaveCount(1);
  // 出ていたターミナルの画面が、そのタイルへ縮む。
  await expect.poll(() => flightsSeen(page)).toEqual(["in moving"]);
  await expect(page.locator("[data-session-overview-flight]")).toHaveCount(0);

  await tile(page, "pelican-42").getByRole("button").tap();
  await expect(overview(page)).toHaveCount(0);
  await expect(drawnRows(page).filter({ visible: true })).toContainText("pelican-42");
  expect(await flightsSeen(page)).toEqual(["in moving", "out moving"]);
  // 選んだあとも、キーボードを上げない（フォーカスは入力欄にもターミナルにも無い）。
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe("TEXTAREA");
});

test("Android の戻るで、移らずに閉じる", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openShellFromNavigation(page);
  await say(page, "mirage");
  await openShellFromNavigation(page);

  await page.getByRole("button", { name: /show all sessions$/ }).tap();
  await expect(overview(page)).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event("sshc-android-back", { cancelable: true })));

  await expect(overview(page)).toHaveCount(0);
  await expect(drawnRows(page).filter({ visible: true })).not.toContainText("mirage-42");
});

test.describe("動きを減らす設定", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } });

  test("縮小画面を動かさず、すぐに開いて閉じる", async ({ page, installation }) => {
    await openApplication(page, installation);
    await openShellFromNavigation(page);
    await watchFlights(page);

    await page.getByRole("button", { name: /show all sessions$/ }).tap();
    await expect(overview(page)).toBeVisible();
    await overview(page).getByRole("button", { name: "Close", exact: true }).tap();

    await expect(overview(page)).toHaveCount(0);
    expect(await flightsSeen(page)).toEqual([]);
  });
});

test("横向きのスマホでは、名前はボタンにならず、全体表示を開かない", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openShellFromNavigation(page);
  await expect(page.getByRole("button", { name: /show all sessions$/ })).toHaveCount(1);

  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.getByRole("button", { name: /show all sessions$/ })).toHaveCount(0);
});
