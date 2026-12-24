// PC のサイドバーの開け閉めと、設定を開いているあいだサイドバーに設定の一覧が出ることを確かめる。
import type { Page } from "@playwright/test";
import { expect, openApplication, openLocalShell, openSection, openSettingsPage, test } from "./support/environment";
import { saveEverything } from "./support/saveBar";
import { programStatusCommand, terminalKeyboard, terminalScreen } from "./support/terminal";
import { watchTerminalStream } from "./support/terminalStream";

const toggleKey = "Alt+b";
const primary = (page: Page) => page.getByRole("navigation", { name: "Primary" });
const settingsList = (page: Page) => page.getByRole("navigation", { name: "Settings" });

// openWithToggleKey は、アプリを開き、サイドバーを開け閉めするキーを決める（既定では割り当てが無い）。
async function openWithToggleKey(page: Page, installation: { url: string }) {
  await openApplication(page, installation);
  await openSection(page, "Keyboard shortcuts");
  await page.getByRole("button", { name: "Assign shortcut: Show or hide the navigation", exact: true }).click();
  await page.keyboard.press(toggleKey);
  await saveEverything(page);
}

test("the sidebar slides, and tells the program its new size once, when it has arrived", async ({ page, installation }) => {
  const stream = watchTerminalStream(page);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openWithToggleKey(page, installation);
  await openLocalShell(page);
  await expect(terminalScreen(page)).toContainText(/[$#%>]/, { timeout: 20_000 });
  await terminalKeyboard(page).focus();

  for (const hidden of ["true", "false"]) {
    const told = stream.sizes.length;
    const before = stream.sizes.at(-1)!;
    // 列の動きの途中の幅も数える。幅が何度も変わっても、知らせる大きさは1つだけになる。
    const widths = page.evaluate(() => new Promise<number>((resolve) => {
      const layout = document.querySelector(".sshc-app-layout > main")!;
      const seen = new Set<number>();
      const observer = new ResizeObserver(([entry]) => { seen.add(Math.round(entry!.contentRect.width)); });
      observer.observe(layout);
      document.querySelector(".sshc-app-layout")!.addEventListener("transitionend", (event) => {
        if ((event as TransitionEvent).propertyName !== "--navigation-openness") return;
        observer.disconnect();
        resolve(seen.size);
      });
    }));
    await page.keyboard.press(toggleKey);
    await expect(page.locator(".sshc-app")).toHaveAttribute("data-navigation-hidden", hidden);
    expect(await widths, "the column jumped instead of sliding").toBeGreaterThan(3);
    await expect.poll(() => stream.sizes.length).toBe(told + 1);
    const after = stream.sizes.at(-1)!;
    if (hidden === "true") expect(after.cols).toBeGreaterThan(before.cols);
    else expect(after.cols).toBeLessThan(before.cols);
  }
});

test("a hidden sidebar is out of reach of the keyboard and the mouse, and its button brings it back", async ({ page, installation }) => {
  await openWithToggleKey(page, installation);
  await openSection(page, "Connections");
  await page.keyboard.press(toggleKey);
  await expect(primary(page)).toHaveCount(0);
  const show = page.getByRole("button", { name: "Show the navigation", exact: true });
  await show.click();
  await expect(primary(page).getByRole("link", { name: "Home", exact: true })).toBeVisible();
  await expect(show).toHaveCount(0);
});

test("opening the settings turns the sidebar into the list of settings, and Back returns to the screen before them", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openLocalShell(page);
  const terminal = page.getByRole("region", { name: /^Terminal for / });
  await expect(terminal).toBeVisible();
  const session = page.url();

  await openSettingsPage(page, "Terminal");
  await expect(primary(page).getByRole("navigation", { name: "Settings" })).toBeVisible();
  await expect(primary(page).getByRole("button", { name: "New session" })).toHaveCount(0);
  await settingsList(page).getByRole("link", { name: "SFTP" }).click();
  await expect(page).toHaveURL(/\/settings\/sftp$/);
  // いくつページを見ても、設定を開く前の画面に1回で戻る。
  await primary(page).getByRole("button", { name: "Back", exact: true }).click();
  await expect(page).toHaveURL(/\/menu$/);
  await expect(settingsList(page)).toHaveCount(0);

  await page.goto(session);
  await expect(terminal).toBeVisible();
});

test("a session waiting for an answer puts a dot on the settings' Back", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openLocalShell(page);
  await expect(terminalScreen(page)).toContainText(/[$#%>]/, { timeout: 20_000 });
  await terminalKeyboard(page).focus();
  await page.keyboard.type(`sleep 4; ${programStatusCommand("state=blocked:kind=permission:app=claude-code")}; read -r _`);
  await page.keyboard.press("Enter");
  await openSettingsPage(page, "General");
  await expect(primary(page).getByRole("button", { name: "Back", exact: true })).toBeVisible();
  await expect(primary(page).getByRole("button", { name: "Back (a session needs you)" }).locator("[data-navigation-attention]")).toBeVisible({ timeout: 15_000 });
});

test("with the sidebar hidden, the list of settings stands beside the page", async ({ page, installation }) => {
  await openWithToggleKey(page, installation);
  await openSettingsPage(page, "General");
  await page.keyboard.press(toggleKey);
  await expect(primary(page)).toHaveCount(0);
  await settingsList(page).getByRole("link", { name: "SFTP" }).click();
  await expect(page).toHaveURL(/\/settings\/sftp$/);
});
