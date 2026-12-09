import type { Page } from "@playwright/test";
import { expect, openApplication, openLocalShell, test } from "./support/environment";
import { serveEngineFromThisMachine } from "./support/remoteEngine";

// セッションの履歴（前に見ていたセッションへ戻る・進む）。既定のキーは Ctrl+Alt+← と Ctrl+Alt+→（Mac では Ctrl+⌘ と
// 矢印も）で、前からの Alt+[ と Alt+] も効く。

function sidebar(page: Page) {
  return page.getByRole("navigation", { name: "Primary" });
}

function sessionRows(page: Page) {
  return sidebar(page).getByRole("list", { name: "Open sessions" }).getByRole("listitem");
}

// shownRow は、ターミナルに出ているセッションの行（aria-current の付いた行）である。
function shownRow(page: Page) {
  return sessionRows(page).filter({ has: page.locator('button[aria-current="true"]') });
}

async function openShells(page: Page, count: number): Promise<string[]> {
  const ids: string[] = [];
  for (let opened = 0; opened < count; opened += 1) {
    await openLocalShell(page);
    await expect(sessionRows(page)).toHaveCount(opened + 1);
    // 開いたセッションが出てから次を開く。出る前に開くと、出なかったセッションは見たことにならない。
    const id = await shownRow(page).getAttribute("data-session-row", { timeout: 15_000 });
    expect(id).not.toBeNull();
    ids.push(id!);
  }
  return ids;
}

async function expectShown(page: Page, sessionId: string) {
  await expect(shownRow(page)).toHaveAttribute("data-session-row", sessionId, { timeout: 15_000 });
}

test("Ctrl+Alt+← で前に見ていたセッションへ戻り、Ctrl+Alt+→ で進む", async ({ page, installation }) => {
  await openApplication(page, installation);
  const [first, second] = await openShells(page, 2);

  await page.keyboard.press("Control+Alt+ArrowLeft");
  await expectShown(page, first!);
  await page.keyboard.press("Control+Alt+ArrowRight");
  await expectShown(page, second!);
});

test("Alt+[ で前に見ていたセッションへ戻り、Alt+] で進み、閉じたセッションは飛ばす", async ({ page, installation }) => {
  await openApplication(page, installation);
  const [first, second, third] = await openShells(page, 3);

  await page.keyboard.press("Alt+BracketLeft");
  await expectShown(page, second!);
  await page.keyboard.press("Alt+BracketLeft");
  await expectShown(page, first!);
  await page.keyboard.press("Alt+BracketRight");
  await expectShown(page, second!);
  await page.keyboard.press("Alt+BracketRight");
  await expectShown(page, third!);

  // 2つ目を閉じると、3つ目から戻る先は1つ目になる。Shift を押して×を押すと、確かめずに閉じる。
  const secondRow = sessionRows(page).and(page.locator(`[data-session-row="${second!}"]`));
  await secondRow.hover();
  await page.keyboard.down("Shift");
  await secondRow.getByRole("button", { name: /^Close / }).click();
  await page.keyboard.up("Shift");
  await expect(sessionRows(page)).toHaveCount(2);

  await page.keyboard.press("Alt+BracketLeft");
  await expectShown(page, first!);
});

test("コマンド検索の「前のセッションに戻る」でも戻れる", async ({ page, installation }) => {
  await openApplication(page, installation);
  const [first] = await openShells(page, 2);

  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Search sessions, hosts, files, snippets and settings" });
  await palette.getByRole("searchbox").fill("session history");
  await palette.getByRole("option", { name: /Back in session history/ }).click();

  await expectShown(page, first!);
});

test("リモートセッションをまたいで戻り、また進む", async ({ page, installation }) => {
  // pelican のエンジンの要求は、このマシンのエンジンへ送る。同じセッションが、このマシンと pelican の両方に見える。
  await serveEngineFromThisMachine(page, { alias: "pelican" });
  await openApplication(page, installation);
  const [shell] = await openShells(page, 1);
  const frame = page.locator("[data-remote-session-frame]");

  // 2番目のリモートセッション（pelican）を選ぶと、pelican の同じセッションが出る。
  await page.keyboard.press("Control+2");
  await expect(frame).toHaveText("Remote session: pelican");
  await expectShown(page, shell!);

  await page.keyboard.press("Alt+BracketLeft");
  await expect(frame).toHaveCount(0);
  await expectShown(page, shell!);

  await page.keyboard.press("Alt+BracketRight");
  await expect(frame).toHaveText("Remote session: pelican");
  await expectShown(page, shell!);
});

// エンジンを替えると、そのエンジンで前に開いていたセッションが一度出てから、開く先が出る。その途中を履歴に足すと、
// 戻る先が途中のセッションになる。
test("状態ごとの並びからほかのリモートセッションのセッションを開いたあと、戻ると元のセッションへ戻る", async ({ page, installation }) => {
  await serveEngineFromThisMachine(page, { alias: "pelican" });
  await openApplication(page, installation);
  const [first, second] = await openShells(page, 2);
  const frame = page.locator("[data-remote-session-frame]");

  // pelican で1つ目のセッションを開いたことにしてから、このマシンの2つ目へ戻る。
  await page.keyboard.press("Control+2");
  await expect(frame).toHaveText("Remote session: pelican");
  await expectShown(page, first!);
  await page.keyboard.press("Control+1");
  await expect(frame).toHaveCount(0);
  await expectShown(page, second!);

  await sidebar(page).getByRole("button", { name: "Group by status" }).click();
  const secondOnPelican = sidebar(page).locator(`[data-session-row="${second!}"]`).filter({ hasText: "pelican" });
  await secondOnPelican.getByRole("button").click();
  await expect(frame).toHaveText("Remote session: pelican");
  await expect(secondOnPelican.getByRole("button")).toHaveAttribute("aria-current", "true", { timeout: 15_000 });

  await page.keyboard.press("Alt+BracketLeft");
  await expect(frame).toHaveCount(0);
  await expect(sidebar(page).locator(`[data-session-row="${second!}"]`).filter({ hasText: "localhost" }).getByRole("button"))
    .toHaveAttribute("aria-current", "true");
});

test.describe("サイドバーのスクロール", () => {
  test.use({ viewport: { width: 1280, height: 460 } });

  test("戻った先のセッションの行が一覧の外にあれば、見える位置へ送る", async ({ page, installation }) => {
    await openApplication(page, installation);
    const opened = await openShells(page, 8);
    const list = sidebar(page).locator("[data-navigation-scroll]");
    // 一覧を一番下まで送ってから、上の端にある行へ戻る。
    await list.evaluate((element) => { element.scrollTop = element.scrollHeight; });
    const target = sessionRows(page).and(page.locator(`[data-session-row="${opened[0]!}"]`));
    await expect(target).not.toBeInViewport();

    // 1つずつ、着いてから次を押す。
    for (const id of opened.slice(0, -1).reverse()) {
      await page.keyboard.press("Alt+BracketLeft");
      await expectShown(page, id);
    }
    await expect(target).toBeInViewport({ ratio: 1 });
  });
});
