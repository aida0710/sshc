import type { Locator, Page } from "@playwright/test";
import { expect, openApplication, openLocalShell, test } from "./support/environment";
import { drawnFontSizeIn, terminalKeyboard } from "./support/terminal";

// 設定のフォントサイズが空欄のときの大きさ（terminal/fontSize.ts の defaultFontSize）。
const settingsSize = 13;

// openTwoPanes は、ローカルシェルを2つ開き、左右に並べる。返すのは左と右のペイン。
async function openTwoPanes(page: Page): Promise<[Locator, Locator]> {
  await openLocalShell(page);
  const first = page.getByRole("region", { name: /^Terminal for / });
  await expect(first).toContainText(/[$#%>]/);
  await first.getByRole("button", { name: "More terminal actions" }).click();
  await page.getByRole("menuitem", { name: "Show in split view on the right" }).click();
  await page.getByRole("dialog", { name: "New session on the right" }).getByRole("button", { name: /^Local shell, localhost/ }).click();
  const panes = page.locator("[data-split-view-pane]");
  await expect(panes).toHaveCount(2);
  for (const pane of await panes.all()) await expect(pane.getByRole("region")).toContainText(/[$#%>]/);
  return [panes.nth(0), panes.nth(1)];
}

// zoomBy は、pane のターミナルで Ctrl+= か Ctrl+- を steps 回押す（負なら小さく）。
async function zoomBy(pane: Locator, steps: number) {
  const keyboard = terminalKeyboard(pane);
  await keyboard.focus();
  for (let step = 0; step < Math.abs(steps); step += 1) await keyboard.press(steps > 0 ? "Control+Equal" : "Control+Minus");
}

function fontSizeTip(pane: Locator, size: number): Locator {
  return pane.getByRole("status").filter({ hasText: `${size}px` });
}

test("キーで変えた大きさを［既定にする］で確かめると、プリセットに保存して、ほかのペインも設定の画面も、読み込み直したあともその大きさになる", async ({ page, installation }) => {
  await openApplication(page, installation);
  const [left, right] = await openTwoPanes(page);
  expect(await drawnFontSizeIn(left)).toBe(settingsSize);
  // 右のペインは、自分で別の大きさに変えておく。
  await zoomBy(right, 7);
  await expect.poll(() => drawnFontSizeIn(right)).toBe(20);

  await zoomBy(left, 3);
  await expect.poll(() => drawnFontSizeIn(left)).toBe(16);
  const tip = fontSizeTip(left, 16);
  await expect(tip.getByRole("button")).toHaveText(["Reset", "Make default"]);

  // キャンセルしたら何も変えず、キーはターミナルに戻る。
  await tip.getByRole("button", { name: "Make default" }).click();
  const dialog = page.getByRole("dialog", { name: "Make 16px the default?" });
  await expect(dialog).toContainText("Saves 16px as the font size of the Standard preset.");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  await expect(terminalKeyboard(left)).toBeFocused();
  expect(await drawnFontSizeIn(left)).toBe(16);

  // ティップが消えていても、もう一度変えれば出る。
  await zoomBy(left, 1);
  await zoomBy(left, -1);
  await fontSizeTip(left, 16).getByRole("button", { name: "Make default" }).click();
  const saved = page.waitForResponse((response) =>
    new URL(response.url()).pathname === "/api/v1/settings/presets/default" && response.request().method() === "PUT");
  await dialog.getByRole("button", { name: "Make default" }).click();
  expect((await saved).ok()).toBe(true);
  await expect(dialog).toBeHidden();

  // 押したペインは設定の大きさになり、戻す先も保存するものも無い。ほかのペインの一時的な大きさは使わなくなる。
  await expect(fontSizeTip(left, 16)).toBeVisible();
  await expect(left.getByRole("status").getByRole("button")).toHaveCount(0);
  await expect.poll(() => drawnFontSizeIn(right)).toBe(16);
  expect(await drawnFontSizeIn(left)).toBe(16);
  await expect(terminalKeyboard(left)).toBeFocused();

  const metadata = JSON.parse(await installation.read("sshc/metadata.json")) as { presets: { id: string; terminal?: { fontSize?: number } }[] };
  expect(metadata.presets[0]).toEqual(expect.objectContaining({ id: "default", terminal: expect.objectContaining({ fontSize: 16 }) }));

  await page.goto(new URL("/settings/terminal", page.url()).href);
  await expect(page.getByRole("spinbutton", { name: "Font size", exact: true })).toHaveValue("16");
  await page.reload();
  await expect(page.getByRole("spinbutton", { name: "Font size", exact: true })).toHaveValue("16");
  // 分割は読み込み直すと解けるので、出ているターミナルを見る。
  await page.goto(new URL("/terminal", page.url()).href);
  await expect.poll(() => drawnFontSizeIn(page.locator("[data-split-view-pane]"))).toBe(16);
});

test("［既定にする］で保存できなかったら、ダイアログに失敗を出し、ターミナルは一時的な大きさのまま残る", async ({ page, installation }) => {
  await openApplication(page, installation);
  // ほかの画面が先に設定を変えたときの答えを、やり直しを含めて毎回返す。
  await page.route("**/api/v1/settings/presets/default", (route) => route.request().method() === "PUT"
    ? route.fulfill({ status: 409, contentType: "application/problem+json", json: { code: "settings_changed", message: "settings changed" } })
    : route.fallback());
  await openLocalShell(page);
  const region = page.getByRole("region", { name: /^Terminal for / });
  await expect(region).toContainText(/[$#%>]/);
  await zoomBy(region, 3);

  await fontSizeTip(region, settingsSize + 3).getByRole("button", { name: "Make default" }).click();
  const dialog = page.getByRole("dialog", { name: `Make ${settingsSize + 3}px the default?` });
  await dialog.getByRole("button", { name: "Make default" }).click();
  await expect(dialog).toContainText("The settings could not be saved.");
  await expect(dialog.getByRole("button", { name: "Make default" })).toBeEnabled();

  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  expect(await drawnFontSizeIn(region)).toBe(settingsSize + 3);
  const metadata = JSON.parse(await installation.read("sshc/metadata.json").catch(() => "{}")) as { presets?: { terminal?: { fontSize?: number } }[] };
  expect(metadata.presets?.[0]?.terminal?.fontSize).toBeUndefined();
});
