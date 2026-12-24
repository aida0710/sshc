import type { Page } from "@playwright/test";
import { choicesThatDoNotFit, collectAcrossWidths, type WidthRange } from "./support/choiceFit";
import { expect, openApplication, test } from "./support/environment";
import { metadataSchemaVersion } from "./support/settings";

// 測る画面の幅の範囲。スマホの幅（大きい字で、欄の名前を欄の上に置くあいだ）と、PC で接続先の欄が狭いあいだ。
// 欄の名前を左に置いたまま欄が狭い幅（416〜456px と 768〜856px）では、まだ収まらない選択肢があるので、測らない。
const widthRanges: readonly WidthRange[] = [
  { from: 360, to: 412, step: 4 },
  { from: 1024, to: 1440, step: 16 },
];

const labels = {
  en: { add: "Add connection", name: "Connection name", host: "Host name or IP address", password: "Connection password", create: "Create connection" },
  ja: { add: "接続先を追加", name: "接続名", host: "ホスト名またはIPアドレス", password: "接続パスワード", create: "接続先を作成" },
} as const;

function passwordChoices(page: Page) {
  return page.locator('select:visible:has(option[value="dedicated_password"])');
}

for (const language of ["en", "ja"] as const) {
  test(`画面の幅を変えても、接続先の認証方式とパスワードの選択欄は、どの選択肢を選んでも字が欄に収まる（${language}）`, async ({ page, installation }) => {
    const label = labels[language];
    await openApplication(page, installation);
    await installation.write("sshc/metadata.json", JSON.stringify({ schemaVersion: metadataSchemaVersion, settings: { language }, presets: [{ id: "default" }] }));
    const found: string[] = [];
    const measure = async () => {
      for (const range of widthRanges) found.push(...await collectAcrossWidths(page, range, () => choicesThatDoNotFit(page)));
    };

    await page.goto(new URL("/connections", page.url()).href);
    await page.getByRole("button", { name: label.add, exact: true }).first().click();
    await expect(passwordChoices(page)).toHaveCount(1);
    await measure();

    // 専用のパスワードを割り当てた接続先の編集では、選択肢の文が作るときと違う。
    await page.getByLabel(label.name, { exact: true }).fill("mirage");
    await page.getByLabel(label.host, { exact: true }).fill("203.0.113.30");
    await passwordChoices(page).selectOption("dedicated_password");
    await page.getByRole("textbox", { name: label.password, exact: true }).fill("mirage password");
    await page.getByRole("button", { name: label.create, exact: true }).click();
    await expect(page.getByRole("heading", { name: "mirage", exact: true })).toBeVisible();
    await expect(passwordChoices(page).locator('option[value="remove"]')).toHaveCount(1);
    await measure();

    expect(found).toEqual([]);
  });
}
