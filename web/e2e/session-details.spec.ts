// PC のターミナルの右に出す、セッションの詳細の列を確かめる。
import type { Page } from "@playwright/test";
import { openShellAsClaudeCode, serveConversation } from "./support/claudeCodeConversation";
import { expect, openApplication, openLocalShell, openSection, test } from "./support/environment";
import { terminalScreen } from "./support/terminal";
import { watchTerminalStream } from "./support/terminalStream";

const wide = { width: 1440, height: 860 };
const details = (page: Page) => page.getByRole("complementary", { name: "Session details" });
const detailsButton = (page: Page) => page.getByRole("button", { name: "Session details", exact: true });

test.use({ viewport: wide });

async function openShell(page: Page, installation: { url: string }) {
  await openApplication(page, installation);
  await openLocalShell(page);
  await expect(terminalScreen(page)).toContainText(/[$#%>]/, { timeout: 20_000 });
}

test("the details slide in beside the terminal, and tell the program its new size once each way", async ({ page, installation }) => {
  const stream = watchTerminalStream(page);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openShell(page, installation);
  await expect(details(page)).toHaveCount(0);

  for (const opened of [true, false]) {
    const told = stream.sizes.length;
    const before = stream.sizes.at(-1)!;
    await detailsButton(page).click();
    await expect(detailsButton(page)).toHaveAttribute("aria-expanded", String(opened));
    await expect(details(page)).toHaveCount(opened ? 1 : 0);
    await expect.poll(() => stream.sizes.length).toBe(told + 1);
    const after = stream.sizes.at(-1)!;
    if (opened) expect(after.cols).toBeLessThan(before.cols);
    else expect(after.cols).toBeGreaterThan(before.cols);
  }
});

test("the details stay open after a reload, leave with the terminal, and give way when the window is narrow", async ({ page, installation }) => {
  await openShell(page, installation);
  await detailsButton(page).click();
  await expect(details(page).getByRole("heading", { name: "Destination" })).toBeVisible();

  await page.reload();
  await expect(details(page).getByRole("heading", { name: "Destination" })).toBeVisible({ timeout: 20_000 });

  await page.setViewportSize({ width: 1100, height: 800 });
  await expect(details(page)).toHaveCount(0);
  await expect(detailsButton(page)).toHaveCount(0);
  await page.setViewportSize(wide);
  await expect(details(page)).toHaveCount(1);

  await openSection(page, "Connections");
  await expect(details(page)).toHaveCount(0);
});

// pageOverflow は、ページがウィンドウより何 px 大きいかである。0 より大きい向きには、画面がまるごと動いてしまう。
const pageOverflow = (page: Page) => page.evaluate(() => {
  const { scrollWidth, clientWidth, scrollHeight, clientHeight } = document.documentElement;
  return { sideways: scrollWidth - clientWidth, down: scrollHeight - clientHeight };
});

test("a session whose files Claude Code changed does not make the page scroll, with the details closed or open", async ({ page, installation }) => {
  // 列の高さに収まらない数にして、列の中だけがスクロールすることも確かめる。
  const changedFiles = Array.from({ length: 60 }, (_, index) => `/work/order-${index}.go`);
  await serveConversation(page, changedFiles.map((path, index) => ({
    id: `t${index}`,
    kind: "tool",
    tool: { name: "Edit", summary: path, detail: "", detailKind: "plain", output: "", state: "finished", fileChange: { path, lines: { added: 3, removed: 1 } } },
  })));
  await openApplication(page, installation);
  await openShellAsClaudeCode(page, "state=idle");

  // 閉じた列も中身を持ち続ける。中身が届いてから測る。
  const lastChanged = page.locator("[data-session-details-pane]").getByTitle("/work/order-59.go");
  await expect(lastChanged).toBeAttached();
  expect(await pageOverflow(page)).toEqual({ sideways: 0, down: 0 });

  await detailsButton(page).click();
  await expect(lastChanged).toBeVisible();
  await expect.poll(() => pageOverflow(page)).toEqual({ sideways: 0, down: 0 });
});
