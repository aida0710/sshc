import type { Locator, Page } from "@playwright/test";
import { expect, openApplication, test } from "./support/environment";
import { saveBar, saveSettings } from "./support/saveBar";

function palette(page: Page) {
  return page.getByRole("dialog", { name: "Search sessions, hosts, files, snippets and settings" });
}

function settingRow(page: Page, id: string) {
  return page.locator(`[data-setting="${id}"]`);
}

// revealedPart は、戻すボタンを載せたときだけ出す箱（ResetToDefaultButton の revealOnHover）。Playwright は不透明度 0 も
// 見えていると数えるので、箱の不透明度で確かめる。ボタンとの間に、出入りの動きの箱（Presence、display: contents）がある。
function revealedPart(reset: Locator) {
  return reset.locator("xpath=../..");
}

// capture は、SSHC_VISUAL_DIR を渡したときだけ画面を撮る（見た目を人が確かめるため）。settle は、動きが落ち着くまで待つ時間。
async function capture(page: Page, name: string, { settle = 0 }: { settle?: number } = {}) {
  if (process.env.SSHC_VISUAL_DIR === undefined) return;
  if (settle > 0) await page.waitForTimeout(settle);
  await page.screenshot({ path: `${process.env.SSHC_VISUAL_DIR}/${name}.png` });
}

// litMilliseconds は、光が灯りきるまでの時間（index.css の sshc-setting-spotlight の 12%）より少し長い時間。
const litMilliseconds = 400;

test("Ctrl+K で名前に無い語から設定の項目を開くと、その行が1回光り、既定に戻すのは保存まで待つ", async ({ page, installation }) => {
  await openApplication(page, installation);
  await page.goto(new URL("/settings/terminal", page.url()).href);
  const fontSize = page.getByRole("spinbutton", { name: "Font size", exact: true });
  await fontSize.fill("18");
  await saveSettings(page);
  await page.goto(new URL("/settings/general", page.url()).href);
  // 読み込み直したので、画面がキーを受け取れるようになるまで待つ。
  await expect(page.getByRole("heading", { name: "General" })).toBeVisible();

  await page.keyboard.press("Control+k");
  await palette(page).getByRole("searchbox").fill("zoom");
  await expect(palette(page).getByRole("option").first()).toHaveAccessibleName(/Font size/);
  await page.keyboard.press("Enter");

  await expect(page).toHaveURL(/\/settings\/terminal\?setting=font-size$/);
  const row = settingRow(page, "font-size");
  await expect(row).toHaveAttribute("data-spotlight", "");
  await expect(row).toBeInViewport();
  await capture(page, "settings-search-spotlight", { settle: litMilliseconds });
  // 光は1回で消え、印も外れる。
  await expect(row).not.toHaveAttribute("data-spotlight");

  const reset = page.getByRole("button", { name: "Reset Font size to default" });
  await row.hover();
  await expect(revealedPart(reset)).toHaveCSS("opacity", "1");
  await capture(page, "settings-reset-hover", { settle: litMilliseconds });
  await reset.click();

  await expect(fontSize).toHaveValue("");
  await expect(fontSize).toBeFocused();
  await expect(saveBar(page)).toBeVisible();
  await saveSettings(page);
  await page.reload();
  await expect(page.getByRole("spinbutton", { name: "Font size", exact: true })).toHaveValue("");
});

test("項目を指す URL で開くと、ほかのタブにある行でも、そのタブを開いて光らせる", async ({ page, installation }) => {
  await openApplication(page, installation);
  await page.goto(new URL("/settings/terminal?setting=hidden-terminals", page.url()).href);

  await expect(page.getByRole("tab", { name: "Behaviour" })).toHaveAttribute("aria-selected", "true");
  await expect(settingRow(page, "hidden-terminals")).toHaveAttribute("data-spotlight", "");
});

test("動きを減らす設定でも、開いた行は光り、少しして消える", async ({ page, installation }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openApplication(page, installation);
  await page.goto(new URL("/settings/terminal?setting=font-size", page.url()).href);
  const row = settingRow(page, "font-size");

  await expect(row).toHaveAttribute("data-spotlight", "");
  await expect.poll(() => row.evaluate((element) => getComputedStyle(element, "::after").opacity)).toBe("1");
  await expect(row).not.toHaveAttribute("data-spotlight");
});

test("保存していない変更があると、戻るでほかのページへ移る前に確かめる", async ({ page, installation }) => {
  await openApplication(page, installation);
  await page.goto(new URL("/settings/general", page.url()).href);
  await page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "Terminal" }).click();
  await page.getByRole("spinbutton", { name: "Font size", exact: true }).fill("18");

  await page.goBack();

  await expect(page.getByRole("dialog").getByRole("button", { name: "Keep editing" })).toBeVisible();
});

test.describe("スマホでは", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 640 } });

  test("既定から変えた行の戻すボタンは、載せなくても出ている", async ({ page, installation }) => {
    await openApplication(page, installation);
    await page.goto(new URL("/settings/terminal?setting=font-size", page.url()).href);
    await page.getByRole("spinbutton", { name: "Font size", exact: true }).fill("18");

    await expect(revealedPart(page.getByRole("button", { name: "Reset Font size to default" }))).toHaveCSS("opacity", "1");
    await capture(page, "settings-reset-phone", { settle: litMilliseconds });
  });
});
