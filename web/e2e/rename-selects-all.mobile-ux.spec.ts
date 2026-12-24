import { expect, openApplication, test } from "./support/environment";

// スマホで名前を変えるときも、今の名前を全部選んで始めることを確かめる。ファイル名の .mobile-ux で、スマホの組み方の
// project（playwright.config.ts の mobile）で動かす。

test("スマホで名前を変えるダイアログの欄を押すと、今の名前が全部選ばれる", async ({ page, installation }) => {
  await openApplication(page, installation);
  await page.getByRole("button", { name: "Navigation", exact: true }).first().tap();
  const navigation = page.getByRole("navigation", { name: "Primary" });
  await navigation.getByRole("button", { name: "New workspace" }).tap();
  await page.getByRole("textbox", { name: "Workspace name" }).fill("mirage");
  await page.getByRole("button", { name: "Create", exact: true }).tap();

  await navigation.getByRole("button", { name: "Workspace actions for mirage" }).tap();
  await page.getByRole("menuitem", { name: "Rename workspace" }).tap();
  // スマホでは、開いただけではキーボードを出さないよう、欄にフォーカスしない。押したときが最初のフォーカスになる。
  const field = page.getByRole("dialog", { name: "Rename workspace" }).getByRole("textbox");
  await field.tap();

  await expect.poll(() => field.evaluate((input: HTMLInputElement) => input.value.slice(input.selectionStart ?? 0, input.selectionEnd ?? 0))).toBe("mirage");
});
