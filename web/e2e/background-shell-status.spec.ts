import type { Page } from "@playwright/test";
import { openShellAsClaudeCode, serveConversation } from "./support/claudeCodeConversation";
import { expect, openApplication, test } from "./support/environment";

test.use({ viewport: { width: 1280, height: 800 } });

// oneShellStillRunning は、返事を終えた Claude Code が、バックグラウンドのシェルを1つ残しているときの文
// （1 shell still running）である。報告の文は base64 で送る。
const oneShellStillRunning = `msg=${Buffer.from("1 shell still running").toString("base64")}`;

const headerLine = (page: Page) => page.locator("main").getByRole("progressbar", { name: "Program progress", exact: true });
const workingRows = (page: Page) => page.locator('[id^="session-status-"]').filter({ hasText: "Working" });

test("a session whose Claude Code only left a shell running stops looking busy, and closing it still says what is running", async ({ page, installation }) => {
  await serveConversation(page, []);
  await openApplication(page, installation);
  await openShellAsClaudeCode(page, "state=working:id=b1", `state=working:${oneShellStillRunning}`);

  // 一覧に報告が届いたことを、閉じる確認の文で確かめる。行と線は、報告が無いときと同じ見え方になる。
  const closing = page.getByRole("dialog");
  await expect(async () => {
    await page.getByRole("button", { name: /^Close / }).first().click();
    await expect(closing).toContainText("1 shell still running", { timeout: 1_000 });
  }).toPass();
  await expect(closing).toContainText("Working");
  await closing.getByRole("button", { name: "Keep it open", exact: true }).click();

  await expect(workingRows(page)).toHaveCount(0);
  await expect(headerLine(page)).toHaveCount(0);
});

test("a session whose Claude Code waits for a background agent keeps looking busy", async ({ page, installation }) => {
  await serveConversation(page, []);
  await openApplication(page, installation);
  await openShellAsClaudeCode(page, "state=working:id=a1", "state=working");

  await expect(workingRows(page)).toHaveCount(1);
  await expect(headerLine(page)).toBeVisible();
});
