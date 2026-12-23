// PC のターミナルの右に出す、セッションの詳細の列を確かめる。
import type { Page } from "@playwright/test";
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
