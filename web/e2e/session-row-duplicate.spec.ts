import { expect, openApplication, openLocalShell, openSection, openSettingsPage, test } from "./support/environment";
import { saveSettings } from "./support/saveBar";
import { openSessionRowMenu } from "./support/sessionRowMenu";
import { fixTouchMode } from "./support/touchMode";

test("PCでは行の［複製］でセッションをもう1つ開き、PC向けの表示を切ると行に［…］が戻る", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openSection(page, "Terminal");
  await openLocalShell(page);
  const navigation = page.getByRole("navigation", { name: "Primary" });
  const rows = navigation.getByRole("list", { name: "Open sessions" }).locator(":scope > li");
  await expect(rows).toHaveCount(1);
  await expect(rows.first().getByRole("button", { name: /^Actions for / })).toHaveCount(0);

  await rows.first().hover();
  await rows.first().getByRole("button", { name: /^Duplicate / }).click();
  await expect(rows).toHaveCount(2);

  await openSettingsPage(page, "Appearance");
  const optimization = page.getByRole("checkbox", { name: "Optimize the display for desktop" });
  await expect(optimization).toBeChecked();
  await optimization.click();
  await saveSettings(page);

  await expect(rows.first().getByRole("button", { name: /^Actions for / })).toHaveCount(1);
  await expect(rows.first().getByRole("button", { name: /^Duplicate / })).toHaveCount(0);
});

test("PCの行の右クリックのメニューは、マウスではドラッグでできる操作を出さず、タッチに固定すると出す", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openSection(page, "Terminal");
  await openLocalShell(page);
  const items = page.getByRole("menuitem");
  await openSessionRowMenu(page);
  await expect(items).toHaveText(["Rename", "Duplicate session"]);
  await page.keyboard.press("Escape");

  await fixTouchMode(page.getByRole("region", { name: /^Terminal for / }), "Use by touch");
  await openSessionRowMenu(page);
  await expect(items).toHaveText(["Rename", "Duplicate session", "Show in split view on the right", "Show in split view below", "Move up", "Move down", "Agents"]);
});

test("PCで［…］が無い行も、キーボード（Shift+F10）でメニューを開け、閉じると行へフォーカスが戻る", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openSection(page, "Terminal");
  await openLocalShell(page);
  const row = page.getByRole("navigation", { name: "Primary" }).getByRole("list", { name: "Open sessions" }).locator(":scope > li > div > button[aria-describedby]").first();
  await row.focus();
  await page.keyboard.press("Shift+F10");
  await expect(page.getByRole("menuitem", { name: "Rename", exact: true })).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(row).toBeFocused();
});
