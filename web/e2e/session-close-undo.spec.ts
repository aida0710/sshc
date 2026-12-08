import { mkdir } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { expect, openApplication, openLocalShell, test } from "./support/environment";
import { drawnRows, programStatusCommand, terminalKeyboard } from "./support/terminal";

// 確かめる見た目を残す場所。指定したときだけ撮る。
const shotDirectory = process.env.SSHC_CLOSE_UNDO_VISUAL_DIR;

async function shot(page: Page, name: string) {
  if (shotDirectory === undefined) return;
  await mkdir(shotDirectory, { recursive: true });
  await page.screenshot({ path: `${shotDirectory}/${name}.png` });
}

function sessionRows(page: Page) {
  return page.getByRole("navigation", { name: "Primary" }).getByRole("list", { name: "Open sessions" }).getByRole("listitem");
}

// openShellShowing は、新しいローカルシェルを開き、それが表示されてから、名前を付けて text を出す。前のシェルが
// まだ表示されているあいだに打つと、前のシェルに入る。
async function openShellShowing(page: Page, text: string) {
  const rows = sessionRows(page);
  const before = await rows.count();
  await openLocalShell(page);
  await expect(rows).toHaveCount(before + 1);
  await expect(rows.nth(before).locator('[aria-current="true"]')).toBeVisible();
  await expect(drawnRows(page)).toContainText(/[$#%>]/, { timeout: 20_000 });
  await terminalKeyboard(page).focus();
  await page.keyboard.type(`printf '\\033]0;${text}\\a'; echo ${text}-output`);
  await page.keyboard.press("Enter");
  await expect(drawnRows(page)).toContainText(`${text}-output`);
}

test("closes an idle shell without asking and brings back the same session, output and place with Undo", async ({ page, installation }) => {
  test.skip(process.platform === "win32", "printf escape sequences are POSIX shell syntax");
  await openApplication(page, installation);
  await openShellShowing(page, "mirage");
  await openShellShowing(page, "pelican");
  await openShellShowing(page, "dunlin");
  const rows = sessionRows(page);
  await expect(rows).toHaveCount(3);

  await page.getByRole("button", { name: "Close pelican" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(rows).toHaveCount(2);
  const notice = page.locator("[data-closed-session-toast]");
  await expect(notice).toContainText("Closed pelican");
  await shot(page, "closed-notice");

  await notice.getByRole("button", { name: "Undo" }).click();
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(1)).toContainText("pelican");
  await expect(notice).toHaveCount(0);
  // 戻したセッションが見え、閉じる前の出力がそのまま残っている。
  await expect(drawnRows(page)).toContainText("pelican-output");
  await shot(page, "restored");
});

test("asks before closing a session whose program is working, naming the program and what it is doing", async ({ page, installation }) => {
  test.skip(process.platform === "win32", "printf escape sequences are POSIX shell syntax");
  await openApplication(page, installation);
  await openShellShowing(page, "r100");
  const message = Buffer.from("Editing files").toString("base64");
  await terminalKeyboard(page).focus();
  await page.keyboard.type(programStatusCommand(`state=working:app=claude-code:msg=${message}`));
  await page.keyboard.press("Enter");
  const row = page.getByRole("button", { name: "r100", exact: true });
  await expect(row).toHaveAccessibleDescription(/Working · Editing files/, { timeout: 15_000 });

  await page.getByRole("button", { name: "Close r100" }).click();
  const confirmation = page.getByRole("dialog", { name: "Close r100?" });
  await expect(confirmation).toContainText("Claude Code");
  await expect(confirmation).toContainText("Working · Editing files");
  await shot(page, "busy-confirmation");
  await confirmation.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.locator("[data-closed-session-toast]")).toContainText("Closed r100");
});

test("brings a closed pane back into its split", async ({ page, installation }) => {
  test.skip(process.platform === "win32", "printf escape sequences are POSIX shell syntax");
  await openApplication(page, installation);
  await openShellShowing(page, "mirage");
  await page.keyboard.press("Control+k");
  await page.getByRole("dialog", { name: "Search sessions, hosts, files, snippets and settings" }).getByRole("searchbox").fill("split right");
  await page.keyboard.press("Enter");
  await page.getByRole("dialog", { name: "New session on the right" }).getByRole("button", { name: /^Local shell, localhost/ }).click();
  const panes = page.locator("[data-split-view-pane]");
  await expect(panes).toHaveCount(2);
  const paneOrder = async () => panes.evaluateAll((elements) => elements.map((element) => element.getAttribute("data-split-view-pane")));
  const before = await paneOrder();

  await page.getByRole("button", { name: "Close mirage" }).click();
  await expect(panes).toHaveCount(1);
  await page.locator("[data-closed-session-toast]").getByRole("button", { name: "Undo" }).click();

  await expect(panes).toHaveCount(2);
  expect(await paneOrder()).toEqual(before);
  await shot(page, "split-restored");
});

test("brings back the last session closed, from Home, to the terminal", async ({ page, installation }) => {
  test.skip(process.platform === "win32", "printf escape sequences are POSIX shell syntax");
  await openApplication(page, installation);
  await openShellShowing(page, "dunlin");

  await page.getByRole("button", { name: "Close dunlin" }).click();
  await expect(sessionRows(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/home$|\/$/);

  await page.locator("[data-closed-session-toast]").getByRole("button", { name: "Undo" }).click();
  await expect(sessionRows(page)).toHaveCount(1);
  await expect(page).toHaveURL(/\/terminal$/);
  await expect(drawnRows(page)).toContainText("dunlin-output");
});
