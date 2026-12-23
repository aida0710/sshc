import type { Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, openApplication, openSection, test } from "./support/environment";
import { markTerminal, terminalKeyboard } from "./support/terminal";
import { chooseEngine, mirageSession, openShellOnR100, serveTwoRemoteMachines, silenceMirage } from "./support/twoRemoteMachines";

// リモートセッションを切り替えて戻る途中で、開いていたものが失われないことを確かめる。

// longRoundTripMs は、海外のサーバーのような往復の長い回線で、一覧が届くまでの間。
const longRoundTripMs = 300;

const panes = (page: Page) => page.locator("[data-split-view-pane]");

// delaySessionLists は、r100 のセッションの一覧が届くまでに、往復の長い回線と同じ間を空ける。
async function delaySessionLists(page: Page, delayMs: number) {
  await page.route("**/api/v1/terminal/sessions", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    return route.continue();
  });
}

test("相手が答える前に元の接続先へ戻しても、分割表示とターミナルが残る", async ({ page, installation }) => {
  await serveTwoRemoteMachines(page);
  await openApplication(page, installation);
  await openShellOnR100(page);
  await panes(page).getByRole("button", { name: "More terminal actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Show in split view on the right", exact: true }).click();
  await page.getByRole("dialog", { name: "New session on the right" }).getByRole("button", { name: /^Duplicate session/ }).click();
  await expect(panes(page)).toHaveCount(2);

  await silenceMirage(page);
  await delaySessionLists(page, longRoundTripMs);
  await chooseEngine(page, "mirage");
  const listed = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/v1/terminal/sessions" && response.request().method() === "GET");
  await chooseEngine(page, "r100");
  await listed;

  await expect(panes(page)).toHaveCount(2);
  await expect(page).toHaveURL(/\/terminal$/);
});

test("セッションの無いlocalhostを経由して戻っても、リモートセッションのターミナルは作り直さない", async ({ page, installation }) => {
  await serveTwoRemoteMachines(page);
  await openApplication(page, installation);
  await openShellOnR100(page);
  const mark = await markTerminal(page, "r100-terminal");

  // r100 の一覧はこのマシンのエンジンが答えるので、localhost にはセッションが無いと答えて分ける。
  await page.route("**/api/v1/terminal/sessions", (route) => route.fulfill({ json: { sessions: [], maxSessions: 50 } }));
  await chooseEngine(page, "localhost");
  await expect(page.getByRole("region", { name: "Home", exact: true })).toBeVisible();
  await page.unroute("**/api/v1/terminal/sessions");
  await chooseEngine(page, "r100");
  await openSection(page, "Terminal");

  await expect(mark).toBeVisible();
});

// slowListMs は、一覧が届くまでに打ち終えて、届く前に確かめられるだけの間。
const slowListMs = 2_000;
const typedFile = "typed-after-switch.txt";

test("切り替えてすぐ打った文字は、一覧が届く前でも、開いていたセッションに全部届く", async ({ page, installation }) => {
  await serveTwoRemoteMachines(page);
  await openApplication(page, installation);
  await openShellOnR100(page);
  await chooseEngine(page, "mirage");
  await expect(page.getByRole("region", { name: /^Terminal for / })).toContainText("mirage$");

  await delaySessionLists(page, slowListMs);
  const listed = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/v1/terminal/sessions" && response.request().method() === "GET");
  // 2番目が r100（先頭は localhost）。
  await page.keyboard.press("Control+2");
  await page.keyboard.type(`echo abcdefghijklmnopqrst > ${typedFile}`);
  await page.keyboard.press("Enter");

  await expect.poll(() => readFile(join(installation.home, typedFile), "utf8").catch(() => ""), { timeout: slowListMs * 0.75 }).toBe("abcdefghijklmnopqrst\n");
  await listed;
  await expect(terminalKeyboard(page)).toBeFocused();
});

test("ほかのリモートセッションのセッションを開くときは、そのセッションが出るまで、前に開いていたターミナルに打たせない", async ({ page, installation }) => {
  const mirage = await serveTwoRemoteMachines(page);
  const other = { ...mirageSession, id: "mirage-other", title: "mirage-other" };
  await page.route("**/api/v1/engines/mirage/terminal/sessions", (route) => route.fulfill({ json: { sessions: [mirageSession, other], maxSessions: 50 } }));
  await page.route("**/api/v1/engines", (route) => route.fulfill({
    json: { engines: [{ alias: "r100", connected: true }, { alias: "mirage", connected: true }] },
  }));
  await openApplication(page, installation);
  await chooseEngine(page, "mirage");
  await expect(page.getByRole("region", { name: /^Terminal for / })).toContainText("mirage$");
  await openShellOnR100(page);
  const navigation = page.getByRole("navigation", { name: "Primary" });
  await navigation.getByRole("button", { name: "Group by status", exact: true }).click();
  const otherRow = navigation.getByRole("button", { name: "mirage-other", exact: true });
  await expect(otherRow).toBeVisible({ timeout: 20_000 });

  await page.route("**/api/v1/engines/mirage/terminal/sessions", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, slowListMs));
    await route.fulfill({ json: { sessions: [mirageSession, other], maxSessions: 50 } });
  });
  await otherRow.click();
  await page.keyboard.type("not for mirage-session");
  await expect(page.locator("[data-split-view-pane]")).toHaveAttribute("data-split-view-pane", other.id, { timeout: 10_000 });
  expect(mirage.typed()).toBe("");
});

test("Homeで、選んでいるリモートセッションの番号のキーを押すと、ターミナルが出てそのまま打てる", async ({ page, installation }) => {
  await serveTwoRemoteMachines(page);
  await openApplication(page, installation);
  await openShellOnR100(page);
  await openSection(page, "Home");
  await expect(page.getByRole("region", { name: "Home", exact: true })).toBeVisible();

  await page.keyboard.press("Control+2");
  await expect(page.getByRole("region", { name: /^Terminal for / })).toBeVisible();
  await expect(terminalKeyboard(page)).toBeFocused();
});
