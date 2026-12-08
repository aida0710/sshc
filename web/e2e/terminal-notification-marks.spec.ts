import { expect, openApplication, openLocalShell, test } from "./support/environment";
import { terminalKeyboard } from "./support/terminal";

// 行のメニューの［ミュート］と［未読にする］。どちらも sshc エンジンが持つので、読み込み直しても残る。
test("mutes a session so its notifications stop marking it, and keeps it muted after a reload", async ({ page, installation }) => {
  test.skip(process.platform === "win32", "printf escape sequences are POSIX shell syntax");
  await openApplication(page, installation);
  const sessions = page.getByRole("navigation", { name: "Primary" }).getByRole("list", { name: "Open sessions" });
  const notifyLater = "sleep 5; printf '\\033]777;notify;Build finished;main.go compiled\\a'";
  const startNotifying = async () => {
    await expect(page.getByRole("region", { name: /^Terminal for / })).toContainText(/[$#%>]/, { timeout: 20_000 });
    await terminalKeyboard(page).focus();
    await page.keyboard.type(notifyLater);
    await page.keyboard.press("Enter");
  };

  // ミュートした行と、比べるためのミュートしていない行に、同じ通知を送らせてから、3つめのセッションへ移る。
  await openLocalShell(page);
  const muted = sessions.getByRole("listitem").nth(0);
  await muted.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Mute" }).click();
  await expect(muted.locator("[data-muted-mark]")).toBeVisible();
  await expect(muted.getByRole("button").first()).toHaveAccessibleDescription(/Muted/);
  await startNotifying();
  await openLocalShell(page);
  await expect(sessions.getByRole("listitem")).toHaveCount(2);
  await startNotifying();
  await openLocalShell(page);
  await expect(sessions.getByRole("listitem")).toHaveCount(3);

  const audible = sessions.getByRole("listitem").nth(1);
  await expect(audible.getByText(/Build finished/)).toBeVisible({ timeout: 20_000 });
  await expect(muted.getByText(/Build finished/)).toHaveCount(0);
  await expect(muted.getByRole("button").first()).not.toHaveAccessibleDescription(/Unread notification/);

  await page.reload();
  await expect(sessions.getByRole("listitem").first().locator("[data-muted-mark]")).toBeVisible({ timeout: 20_000 });
});

test("marks a session unread from its menu, and the mark goes when the session is next opened", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openLocalShell(page);
  await openLocalShell(page);
  const sessions = page.getByRole("navigation", { name: "Primary" }).getByRole("list", { name: "Open sessions" });
  await expect(sessions.getByRole("listitem")).toHaveCount(2);
  const first = sessions.getByRole("listitem").first();
  const firstButton = first.getByRole("button").first();

  await first.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Mark as unread" }).click();
  await expect(firstButton).toHaveAccessibleDescription(/Unread notification/);
  await expect(page.getByRole("button", { name: "Unread 1" })).toBeVisible();

  await firstButton.click();
  await expect(firstButton).not.toHaveAccessibleDescription(/Unread notification/);
  await page.reload();
  await expect(sessions.getByRole("listitem").first().getByRole("button").first()).not.toHaveAccessibleDescription(/Unread notification/, { timeout: 20_000 });
});
