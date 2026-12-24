import type { Page } from "@playwright/test";
import { expect, openApplication, openLocalShell, test } from "./support/environment";
import { serveEngineFromThisMachine } from "./support/remoteEngine";
import { terminalKeyboard } from "./support/terminal";

// サイドバーのセッションの一覧を、状態ごとに並べる（Activity）。プログラムの状態は、Claude Code の代わりにシェルの
// printf で OSC 7501 を送って作る。

const reportProgramStatus = (fields: string) => `printf '\\033]7501;${fields}\\033\\\\'`;
const base64Of = (text: string) => Buffer.from(text).toString("base64");

async function typeInTerminal(page: Page, line: string) {
  await terminalKeyboard(page).focus();
  await page.keyboard.type(line);
  await page.keyboard.press("Enter");
}

function sidebar(page: Page) {
  return page.getByRole("navigation", { name: "Primary" });
}

async function openShell(page: Page) {
  const rows = sidebar(page).getByRole("list", { name: "Open sessions" }).getByRole("listitem");
  const before = await rows.count();
  await openLocalShell(page);
  await expect(rows).toHaveCount(before + 1);
  await expect(page.getByRole("region", { name: /^Terminal for / })).toContainText(/[$#%>]/, { timeout: 20_000 });
}

// 1つ目のシェルは作業中と言い、Enter を押すと許可を待つと言う。2つ目のシェルは何も言わない。
async function openWorkingAndQuietShells(page: Page) {
  await openShell(page);
  await typeInTerminal(page, [
    reportProgramStatus(`state=working:msg=${base64Of("Reading files")}`),
    "read -r _",
    reportProgramStatus(`state=blocked:kind=permission:msg=${base64Of("Run npm test?")}`),
    "read -r _",
  ].join("; "));
  await openShell(page);
}

test.skip(process.platform === "win32", "printf escape sequences are POSIX shell syntax");

test("状態ごとの並びは、待っているセッションを先に並べ、状態が変わった行をまとまりの間で移し、並べ方を覚える", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openWorkingAndQuietShells(page);

  const groupByStatus = sidebar(page).getByRole("button", { name: "Group by status" });
  await groupByStatus.click();
  await expect(groupByStatus).toHaveAttribute("aria-pressed", "true");
  const headings = sidebar(page).getByRole("heading", { level: 2 });
  await expect(headings).toHaveText(["Working", "Other"], { timeout: 15_000 });
  const working = sidebar(page).getByRole("list", { name: "Working" });
  await expect(working).toContainText("Reading files");

  // 作業中のシェルを開いて Enter を押すと、許可を待ち始め、行が先頭のまとまりへ移る。
  await working.getByRole("button").first().click();
  await terminalKeyboard(page).focus();
  await page.keyboard.press("Enter");
  await expect(headings).toHaveText(["Waiting", "Other"], { timeout: 15_000 });
  const waiting = sidebar(page).getByRole("list", { name: "Waiting" });
  await expect(waiting.locator("[data-activity-message=framed]")).toHaveText("Needs permission · Run npm test?");
  // 移った行は、前の位置から滑って着き、着いたら動きは残らない。
  await expect(waiting.getByRole("listitem")).toHaveCSS("translate", "none");

  await page.reload();
  await expect(sidebar(page).getByRole("button", { name: "Group by status" })).toHaveAttribute("aria-pressed", "true");
  await expect(sidebar(page).getByRole("heading", { level: 2 })).toHaveText(["Waiting", "Other"], { timeout: 15_000 });
});

test("Alt+Shift+Home を押すたびに、状態ごとの並びの順で次の対応待ちのセッションへ移り、無ければ無いことを知らせる", async ({ page, installation }) => {
  await openApplication(page, installation);
  const terminal = page.getByRole("region", { name: /^Terminal for / });
  await openShell(page);
  await page.keyboard.press("Alt+Shift+Home");
  await expect(page.getByText("No more sessions are waiting")).toBeVisible();

  for (const marker of ["waits-first", "waits-second"]) {
    await openShell(page);
    await typeInTerminal(page, `${reportProgramStatus(`state=blocked:kind=permission:msg=${base64Of(marker)}`)}; read -r _`);
    await expect(sidebar(page).getByRole("list", { name: "Open sessions" })).toContainText(marker, { timeout: 15_000 });
  }
  await openShell(page);

  // 状態ごとの並びは、待ち始めたのが新しいものを上に置く。いちばん下の次は、いちばん上へ戻る。
  for (const marker of ["waits-second", "waits-first", "waits-second"]) {
    await terminalKeyboard(page).focus();
    await page.keyboard.press("Alt+Shift+Home");
    await expect(terminal).toContainText(base64Of(marker));
  }

  await page.keyboard.press("Control+k");
  await page.getByRole("dialog").getByRole("searchbox").fill("next waiting");
  await expect(page.getByRole("dialog").getByRole("option").first()).toHaveAccessibleName(/Next waiting session/);
  await page.keyboard.press("Enter");
  await expect(terminal).toContainText(base64Of("waits-first"));
});

test("状態ごとの並びは、ほかのリモートセッションのセッションも並べ、押すとそのリモートセッションに切り替えて開く", async ({ page, installation }) => {
  // pelican のエンジンの要求は、このマシンのエンジンへ送る。同じセッションが、このマシンと pelican の両方に見える。
  await serveEngineFromThisMachine(page, { alias: "pelican" });
  await openApplication(page, installation);
  await openShell(page);
  await typeInTerminal(page, `${reportProgramStatus("state=blocked:kind=permission")}; read -r _`);
  await sidebar(page).getByRole("button", { name: "Group by status" }).click();

  const waiting = sidebar(page).getByRole("list", { name: "Waiting" });
  const onPelican = waiting.getByRole("listitem").filter({ hasText: "Main · pelican" });
  await expect(onPelican).toBeVisible({ timeout: 15_000 });
  await expect(waiting.getByRole("listitem").filter({ hasText: "Main · localhost" })).toBeVisible();

  await onPelican.getByRole("button").click();
  await expect(sidebar(page).getByRole("button", { name: /^Choose the remote session engine/ })).toContainText("pelican");
  await expect(onPelican.getByRole("button")).toHaveAttribute("aria-current", "true", { timeout: 15_000 });
  await expect(page.getByRole("region", { name: /^Terminal for / })).toBeVisible();
  // pelican を選んだあとは、このマシンのセッションが、ほかのエンジンの行として並ぶ。
  await expect(waiting.getByRole("listitem").filter({ hasText: "Main · localhost" })).toBeVisible({ timeout: 15_000 });
  await expect(waiting.getByRole("listitem")).toHaveCount(2);
});

test("隠したサイドバーを開くボタンに、待っているセッションがあることを点で出す", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openShell(page);
  // Enter を押すまで待ってから、許可を待ち始める。
  await typeInTerminal(page, `read -r _; ${reportProgramStatus("state=blocked:kind=permission")}; read -r _`);
  await page.evaluate(() => window.localStorage.setItem("sshc.navigation.hidden.v1", "hidden"));
  await page.reload();
  await expect(page.getByRole("button", { name: "Show the navigation", exact: true })).toBeVisible();

  await terminalKeyboard(page).focus();
  await page.keyboard.press("Enter");
  const show = page.getByRole("button", { name: "Show the navigation (a session needs you)", exact: true });
  await expect(show).toBeVisible({ timeout: 15_000 });
  await expect(show.locator("[data-navigation-attention]")).toBeVisible();
});

test.describe("スマホ", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 800 } });

  test("スマホのサイドバーでも、状態ごとの並びに切り替えられる", async ({ page, installation }) => {
    await openApplication(page, installation);
    await page.getByRole("button", { name: "Navigation", exact: true }).first().tap();
    const groupByStatus = sidebar(page).getByRole("button", { name: "Group by status" });
    await groupByStatus.tap();
    await expect(groupByStatus).toHaveAttribute("aria-pressed", "true");
    await expect(sidebar(page)).toContainText("Activity");
  });
});
