import { mkdir } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { cutOffTexts } from "./support/cutOffText";
import { expect, openApplication, openLocalShell, openSettingsPage, test } from "./support/environment";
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

// openShellOnTheRight は、選んでいるペインの右に新しいローカルシェルを開いて、分割にする。もう分割しているときは、
// 右に置くセッションを選ぶ問いが先に出るので、そこで新しいセッションを選ぶ。
async function openShellOnTheRight(page: Page, { inSplit }: { inSplit: boolean }) {
  await page.keyboard.press("Control+k");
  await page.getByRole("dialog", { name: "Search sessions, hosts, files, snippets and settings" }).getByRole("searchbox").fill("split right");
  await page.keyboard.press("Enter");
  if (inSplit) await page.getByRole("dialog", { name: "Choose a session to split" }).getByRole("button", { name: "New session" }).click();
  await page.getByRole("dialog", { name: "New session on the right" }).getByRole("button", { name: /^Local shell, localhost/ }).click();
}

function splitPanes(page: Page) {
  return page.locator("[data-split-view-pane]");
}

// splitPaneOrder は、分割のペインのセッションを、画面に並んだ順に返す。
async function splitPaneOrder(page: Page) {
  return splitPanes(page).evaluateAll((elements) => elements.map((element) => element.getAttribute("data-split-view-pane")));
}

// splitPaneWidths は、分割のペインの幅を、画面に並んだ順に返す。並びが同じでも、組み方が変わると幅が変わる。
async function splitPaneWidths(page: Page) {
  return splitPanes(page).evaluateAll((elements) => elements.map((element) => Math.round(element.getBoundingClientRect().width)));
}

test("asks before closing an idle shell, offers the undo once confirmed, and still brings it back from the command search", async ({ page, installation }) => {
  test.skip(process.platform === "win32", "printf escape sequences are POSIX shell syntax");
  await openApplication(page, installation);
  await openShellShowing(page, "mirage");
  await openShellShowing(page, "pelican");
  const rows = sessionRows(page);
  await expect(rows).toHaveCount(2);

  await page.getByRole("button", { name: "Close pelican" }).click();
  const confirmation = page.getByRole("dialog", { name: "Close pelican on localhost?" });
  await expect(rows).toHaveCount(2);
  await shot(page, "idle-confirmation");
  await confirmation.getByRole("button", { name: "Close", exact: true }).click();
  await expect(rows).toHaveCount(1);
  // 確かめてから閉じても、閉じた知らせから戻せる。
  const notices = page.locator("[data-closed-session-toast]");
  await expect(notices).toHaveCount(1);
  await expect(notices).toContainText("Closed pelican");
  await shot(page, "confirmed-notice");
  await notices.getByRole("button", { name: "Undo" }).click();
  await expect(rows).toHaveCount(2);
  await expect(drawnRows(page)).toContainText("pelican-output");

  // 知らせを消したあとも、取り消せるあいだはコマンド検索から戻せる。
  await page.getByRole("button", { name: "Close pelican" }).click();
  await page.getByRole("dialog", { name: "Close pelican on localhost?" }).getByRole("button", { name: "Close", exact: true }).click();
  await expect(rows).toHaveCount(1);
  await notices.getByRole("button", { name: "Dismiss" }).click();
  await expect(notices).toHaveCount(0);
  await page.keyboard.press("Control+k");
  await page.getByRole("dialog", { name: "Search sessions, hosts, files, snippets and settings" }).getByRole("searchbox").fill("Reopen closed session");
  await page.keyboard.press("Enter");
  await expect(rows).toHaveCount(2);
  // 戻したセッションが見え、閉じる前の出力がそのまま残っている。
  await expect(drawnRows(page)).toContainText("pelican-output");
  await shot(page, "restored");
});

test("Shift closes without asking and keeps an undo for each session closed in a row", async ({ page, installation }) => {
  test.skip(process.platform === "win32", "printf escape sequences are POSIX shell syntax");
  await openApplication(page, installation);
  await openShellShowing(page, "mirage");
  await openShellShowing(page, "pelican");
  await openShellShowing(page, "dunlin");
  const rows = sessionRows(page);
  await expect(rows).toHaveCount(3);

  await page.getByRole("button", { name: "Close pelican" }).click({ modifiers: ["Shift"] });
  await page.getByRole("button", { name: "Close dunlin" }).click({ modifiers: ["Shift"] });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(rows).toHaveCount(1);
  const notices = page.locator("[data-closed-session-toast]");
  await expect(notices).toHaveCount(2);
  await shot(page, "closed-notices");

  // 先に閉じたほうも、あとから閉じたものに置き換えられずに戻せる。
  await notices.filter({ hasText: "Closed pelican" }).getByRole("button", { name: "Undo" }).click();
  await expect(rows).toHaveCount(2);
  await expect(drawnRows(page)).toContainText("pelican-output");
  await expect(notices).toHaveCount(1);
  await expect(notices).toContainText("Closed dunlin");
});

test("取り消しに失敗しても知らせが残り、もう一度押すと戻る", async ({ page, installation }) => {
  test.skip(process.platform === "win32", "printf escape sequences are POSIX shell syntax");
  await openApplication(page, installation);
  await openShellShowing(page, "mirage");
  await openShellShowing(page, "pelican");
  const rows = sessionRows(page);
  await expect(rows).toHaveCount(2);
  await page.getByRole("button", { name: "Close pelican" }).click({ modifiers: ["Shift"] });
  await expect(rows).toHaveCount(1);
  const notices = page.locator("[data-closed-session-toast]");

  // 最初の1回だけ、エンジンに届かないようにする。
  await page.route("**/undo-close", (route) => route.abort(), { times: 1 });
  await notices.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("The closed session could not be brought back.")).toBeVisible();
  await expect(rows).toHaveCount(1);
  await expect(notices).toContainText("Closed pelican");

  await notices.getByRole("button", { name: "Undo" }).click();
  await expect(rows).toHaveCount(2);
  await expect(notices).toHaveCount(0);
  await expect(drawnRows(page)).toContainText("pelican-output");
});

test("空白の無い長い名前のセッションを閉じると、知らせに名前が最後まで見える", async ({ page, installation }) => {
  test.skip(process.platform === "win32", "printf escape sequences are POSIX shell syntax");
  const name = "pelican_production_kubernetes_node_pool_standby_replica_west_002";
  await openApplication(page, installation);
  await openShellShowing(page, name);

  await page.getByRole("button", { name: `Close ${name}` }).click({ modifiers: ["Shift"] });

  const notice = page.locator("[data-closed-session-toast]");
  await expect(notice).toContainText(`Closed ${name}`);
  expect(await cutOffTexts(notice)).toEqual([]);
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
  const confirmation = page.getByRole("dialog", { name: "Close r100 on localhost?" });
  await expect(confirmation).toContainText("Claude Code");
  await expect(confirmation).toContainText("Working · Editing files");
  await shot(page, "busy-confirmation");
  await confirmation.getByRole("button", { name: "Close", exact: true }).click();
  await expect(sessionRows(page)).toHaveCount(0);
  await expect(page.locator("[data-closed-session-toast]")).toContainText("Closed r100");
});

test("brings a closed pane back into its split", async ({ page, installation }) => {
  test.skip(process.platform === "win32", "printf escape sequences are POSIX shell syntax");
  await openApplication(page, installation);
  await openShellShowing(page, "mirage");
  await openShellOnTheRight(page, { inSplit: false });
  const panes = splitPanes(page);
  await expect(panes).toHaveCount(2);
  const before = await splitPaneOrder(page);

  await page.getByRole("button", { name: "Close mirage" }).click({ modifiers: ["Shift"] });
  await expect(panes).toHaveCount(1);
  await page.locator("[data-closed-session-toast]").getByRole("button", { name: "Undo" }).click();

  await expect(panes).toHaveCount(2);
  expect(await splitPaneOrder(page)).toEqual(before);
  await shot(page, "split-restored");
});

test("brings back the last session closed, from Home, to the terminal", async ({ page, installation }) => {
  test.skip(process.platform === "win32", "printf escape sequences are POSIX shell syntax");
  await openApplication(page, installation);
  await openShellShowing(page, "dunlin");

  await page.getByRole("button", { name: "Close dunlin" }).click({ modifiers: ["Shift"] });
  await expect(sessionRows(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/home$|\/$/);

  await page.locator("[data-closed-session-toast]").getByRole("button", { name: "Undo" }).click();
  await expect(sessionRows(page)).toHaveCount(1);
  await expect(page).toHaveURL(/\/terminal$/);
  await expect(drawnRows(page)).toContainText("dunlin-output");
});

test("スマホの入力欄に送信していない文を残して閉じても、取り消すと続きから入力できる", async ({ page, installation }) => {
  test.skip(process.platform === "win32", "printf escape sequences are POSIX shell syntax");
  await openApplication(page, installation);
  await openShellShowing(page, "dunlin");
  await page.setViewportSize({ width: 412, height: 842 });
  const field = page.getByRole("textbox", { name: "Text to send to the terminal" });
  await field.fill("echo unsent");

  await page.getByRole("button", { name: "Navigation", exact: true }).first().click();
  await page.getByRole("button", { name: "Close dunlin" }).click({ modifiers: ["Shift"] });
  await expect(field).toHaveCount(0);
  await page.locator("[data-closed-session-toast]").getByRole("button", { name: "Undo" }).click();

  await expect(drawnRows(page)).toContainText("dunlin-output");
  await expect(field).toHaveValue("echo unsent");
});

test("closes every session from the settings with one notice that brings them all back", async ({ page, installation }) => {
  test.skip(process.platform === "win32", "printf escape sequences are POSIX shell syntax");
  await openApplication(page, installation);
  await openShellShowing(page, "mirage");
  await openShellShowing(page, "dunlin");

  await openSettingsPage(page, "Open connections");
  const region = page.getByRole("region", { name: "Open connections" });
  await region.getByRole("button", { name: "Close every connection" }).click();
  await page.getByRole("button", { name: "Close them all" }).click();
  await expect(region.getByText("0 open")).toBeVisible();
  const notices = page.locator("[data-closed-session-toast]");
  await expect(notices).toHaveCount(1);
  await expect(notices).toContainText("Closed 2 sessions");
  await shot(page, "closed-all-notice");

  await notices.getByRole("button", { name: "Undo" }).click();
  await expect(page).toHaveURL(/\/terminal$/);
  await expect(sessionRows(page)).toHaveCount(2);
  await expect(notices).toHaveCount(0);
  await expect(drawnRows(page)).toContainText(/(mirage|dunlin)-output/);
});

test("puts a split of three panes back as it was when every session is closed and brought back together", async ({ page, installation }) => {
  test.skip(process.platform === "win32", "printf escape sequences are POSIX shell syntax");
  await openApplication(page, installation);
  await openShellShowing(page, "mirage");
  await openShellOnTheRight(page, { inSplit: false });
  await expect(splitPanes(page)).toHaveCount(2);
  await openShellOnTheRight(page, { inSplit: true });
  await expect(splitPanes(page)).toHaveCount(3);
  const before = await splitPaneOrder(page);
  const widthsBefore = await splitPaneWidths(page);

  await openSettingsPage(page, "Open connections");
  await page.getByRole("region", { name: "Open connections" }).getByRole("button", { name: "Close every connection" }).click();
  await page.getByRole("button", { name: "Close them all" }).click();
  const notices = page.locator("[data-closed-session-toast]");
  await expect(notices).toContainText("Closed 3 sessions");
  await notices.getByRole("button", { name: "Undo" }).click();

  await expect(sessionRows(page)).toHaveCount(3);
  await expect(splitPanes(page)).toHaveCount(3);
  expect(await splitPaneOrder(page)).toEqual(before);
  expect(await splitPaneWidths(page)).toEqual(widthsBefore);
  // 同じ番号の分割として戻り、新しい分割を作らない。
  await expect(page.getByRole("list", { name: "Split views" }).getByRole("button", { name: "Split 1", exact: true })).toBeVisible();
});
