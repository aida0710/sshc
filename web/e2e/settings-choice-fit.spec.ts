import { choicesThatDoNotFit, collectAcrossWidths } from "./support/choiceFit";
import { expect, openApplication, test } from "./support/environment";
import { metadataSchemaVersion } from "./support/settings";

// 測る画面の幅の範囲。スマホの幅と、PC で設定の欄が狭いあいだ。範囲の中では画面の作り（スマホか PC か）が変わらない
// ので、幅だけを少しずつ変えて測る。欄を横に並べるか縦に積むかが変わる幅も、この中にある。
const widthRanges = [
  { from: 360, to: 480, step: 4 },
  { from: 1024, to: 1440, step: 16 },
];

// ready は、選択欄が出そろったかを確かめる欄と、その中の選択欄の数。
const settingsPages = [
  { name: "ターミナルの表示", path: "/settings/terminal", ready: { setting: "background-fit", selects: 2 } },
  { name: "セッション", path: "/settings/sessions", ready: { setting: "session-title", selects: 1 } },
  { name: "SFTP", path: "/settings/sftp", ready: { setting: "finished-transfers", selects: 1 } },
];

for (const { name, path, ready } of settingsPages) for (const language of ["en", "ja"] as const) {
  test(`画面の幅を変えても、${name}の設定の選択欄は、どの選択肢を選んでも字が欄に収まる（${language}）`, async ({ page, installation }) => {
    await openApplication(page, installation);
    await installation.write("sshc/metadata.json", JSON.stringify({ schemaVersion: metadataSchemaVersion, settings: { language }, presets: [{ id: "default" }] }));
    const found: string[] = [];
    for (const range of widthRanges) {
      await page.setViewportSize({ width: range.from, height: 900 });
      await page.goto(new URL(path, page.url()).href);
      await expect(page.locator(`[data-setting="${ready.setting}"] select`)).toHaveCount(ready.selects);
      found.push(...await collectAcrossWidths(page, range, () => choicesThatDoNotFit(page)));
    }
    expect(found).toEqual([]);
  });
}
