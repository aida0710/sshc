import { join } from "node:path";
import { expect, openApplication, openSection, test } from "./support/environment";
import { saveBar, saveSettings } from "./support/saveBar";

// The speed limit belongs to the preset, so each machine can choose its own; recovery after a lost connection
// is a global setting, the same on every machine.
test("saves the aggregate speed limit in the preset and bounded recovery in the global settings across a reload", async ({ page, installation }) => {
  await page.setViewportSize({ width: 1800, height: 900 });
  await openApplication(page, installation);
  await openSection(page, "SFTP");
  await page.getByRole("button", { name: "Expand Transfer Manager", exact: true }).click();
  await page.getByRole("button", { name: "Transfer settings", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/sftp$/);
  await expect(page.getByRole("heading", { name: "SFTP", exact: true })).toBeVisible();

  const speed = page.getByRole("textbox", { name: "Speed limit", exact: true });
  await expect(speed).toHaveValue("0");
  const speedSaved = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/v1/settings/presets/default" && response.request().method() === "PUT");
  await speed.fill("128");
  await speed.press("Enter");
  expect((await speedSaved).status()).toBe(200);
  await expect(speed).toHaveValue("128");

  // どのマシンでも同じ値の項目も、同じページの下にある。
  const recovery = page.getByRole("checkbox", { name: "Resume automatically", exact: true });
  await recovery.click();
  await expect(recovery).toBeChecked();
  const attempts = page.getByRole("textbox", { name: "Reconnect limit", exact: true });
  await expect(attempts).toHaveValue("3");
  await attempts.fill("2");
  await saveSettings(page, "global");

  const saved = JSON.parse(await installation.read("sshc/metadata.json")) as {
    settings?: { fileTransfers?: { autoReconnect?: boolean; maxReconnectAttempts?: number } };
    presets: { fileTransfers?: { speedLimitBytesPerSecond?: number } }[];
  };
  expect(saved.presets[0]?.fileTransfers).toMatchObject({ speedLimitBytesPerSecond: 128 * 1024 });
  expect(saved.settings?.fileTransfers).toMatchObject({ autoReconnect: true, maxReconnectAttempts: 2 });
  await page.reload();
  await expect(recovery).toBeChecked();
  await expect(attempts).toHaveValue("2");
  if (process.env.SSHC_VISUAL_DIR) await page.screenshot({ path: join(process.env.SSHC_VISUAL_DIR, "transfer-recovery-settings-en.png"), fullPage: true });
  await expect(speed).toHaveValue("128");
});

// 欄の上でホイールを回すのは、ページをスクロールするつもりの操作なので、値を変えない。
test("keeps the typed number when the wheel turns over a focused number field", async ({ page, installation }) => {
  // ページが画面より長くなり、ホイールでスクロールできる高さにする。
  await page.setViewportSize({ width: 1280, height: 500 });
  await openApplication(page, installation);
  await page.goto(new URL("/settings/sftp", page.url()).href);
  const speed = page.getByRole("textbox", { name: "Speed limit", exact: true });
  await speed.fill("500");
  await speed.press("Enter");
  await expect(saveBar(page)).toHaveCount(0);

  await speed.hover();
  const before = await speed.boundingBox();
  if (before === null) throw new Error("the speed limit field is not on the screen");
  await page.mouse.wheel(0, 120);

  // ページが動いたら、ホイールは処理し終わっている。
  await expect.poll(async () => (await speed.boundingBox())?.y).toBeLessThan(before.y);
  await expect(speed).toHaveValue("500");
  await expect(saveBar(page)).toHaveCount(0);
});
