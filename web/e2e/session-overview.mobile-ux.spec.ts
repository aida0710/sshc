import type { Page } from "@playwright/test";
import { expect, openApplication, test } from "./support/environment";
import { drawnRows, shownFirstRowRects, terminalDrawingRects } from "./support/terminal";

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

// Margins は、画面の1行目の行の左上が、囲む枠の中の左上からどれだけ離れているかを、枠の幅と高さに対する比で表したもの。
type Margins = { left: number; top: number };

// terminalMargins は、出ているターミナルの1行目が、ターミナルの枠の中（線の内側）でどこにあるか。
async function terminalMargins(page: Page): Promise<Margins> {
  const { row, host } = await shownFirstRowRects(page);
  return { left: (row.x - host.x) / host.width, top: (row.y - host.y) / host.height };
}

// tileMargins は、タイルの縮小画面の1行目が、縮小画面の枠の中でどこにあるか。
function tileMargins(tileWithText: ReturnType<typeof tile>): Promise<Margins> {
  return tileWithText.locator("[data-screen-preview]").evaluate((preview) => {
    const frame = preview.getBoundingClientRect();
    const row = preview.querySelector(":scope > span > span")!.getBoundingClientRect();
    return { left: (row.left - frame.left) / frame.width, top: (row.top - frame.top) / frame.height };
  });
}

test("タイルの縮小画面は、ターミナルと同じ比の余白を置き、1行目の字を枠と角で切らない", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openShellFromNavigation(page);
  await say(page, "pelican");
  const terminal = await terminalMargins(page);

  await page.getByRole("button", { name: /show all sessions$/ }).tap();
  await expect(page.locator("[data-session-overview-flight]")).toHaveCount(0);
  const shown = await tileMargins(tile(page, "pelican-42"));

  expect(terminal.left).toBeGreaterThan(0);
  expect(shown.left).toBeCloseTo(terminal.left, 2);
  expect(shown.top).toBeCloseTo(terminal.top, 2);
});

// TextEdges は、字を並べた領域の左・上・右・下の端が、囲む枠（線を含む）の左上からどれだけ離れているか（px）。
type TextEdges = { left: number; top: number; right: number; bottom: number };

// shownTextEdges は、出ているターミナルの字の領域（xterm.js の .xterm-screen。桁×マスの幅と行×マスの高さ）の端を、
// ターミナルの枠から測る。字の領域の右と下には、スクロールバーの列と、マスで割り切れない余りが残る。
async function shownTextEdges(page: Page): Promise<TextEdges> {
  const { frame } = await shownFirstRowRects(page);
  const { screen } = await terminalDrawingRects(page);
  return { left: screen.x - frame.x, top: screen.y - frame.y, right: screen.x + screen.width - frame.x, bottom: screen.y + screen.height - frame.y };
}

// 実機の幅（QA の 360dp と 412dp）。広がりきった縮小画面の字の領域は、どちらでもターミナルの字の領域と 1px 以内で重なる。
const phoneScreens = [{ width: 360, height: 780 }, { width: 412, height: 915 }];

for (const screen of phoneScreens) {
  test(`幅${screen.width}pxで、選んだタイルの縮小画面は、広がりきると字の領域がターミナルの字の領域と重なる`, async ({ page, installation }) => {
    await page.setViewportSize(screen);
    await openApplication(page, installation);
    await openShellFromNavigation(page);
    await say(page, "pelican");
    await openShellFromNavigation(page);
    await say(page, "dunlin");
    await page.getByRole("button", { name: /show all sessions$/ }).tap();
    await expect(page.locator("[data-session-overview-flight]")).toHaveCount(0);
    // 広がる動きを長くして、動いているあいだに、広がりきった形（transform の無い形）を測る。
    await page.evaluate(() => {
      const slow = document.createElement("style");
      slow.textContent = ":root { --transition-duration-move: 20s !important; }";
      document.head.append(slow);
    });

    await tile(page, "pelican-42").getByRole("button").tap();
    const flying = page.locator('[data-session-overview-flight="out"]');
    await expect(flying).toHaveCount(1);
    const flight = await flying.evaluate((element): TextEdges => {
      element.style.transition = "none";
      element.style.transform = "none";
      const frame = element.getBoundingClientRect();
      const text = element.querySelector("[data-screen-preview] > span")!.getBoundingClientRect();
      return { left: text.left - frame.left, top: text.top - frame.top, right: text.right - frame.left, bottom: text.bottom - frame.top };
    });
    const terminal = await shownTextEdges(page);

    expect(Math.abs(flight.left - terminal.left)).toBeLessThanOrEqual(1);
    expect(Math.abs(flight.top - terminal.top)).toBeLessThanOrEqual(1);
    expect(Math.abs(flight.right - terminal.right)).toBeLessThanOrEqual(1);
    expect(Math.abs(flight.bottom - terminal.bottom)).toBeLessThanOrEqual(1);
  });
}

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
