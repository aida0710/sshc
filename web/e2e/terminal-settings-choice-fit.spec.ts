import type { Page } from "@playwright/test";
import { expect, openApplication, test } from "./support/environment";
import { metadataSchemaVersion } from "./support/settings";

// 測る画面の幅の範囲。スマホの幅と、PC で設定の欄が狭いあいだ。範囲の中では画面の作り（スマホか PC か）が変わらない
// ので、幅だけを少しずつ変えて測る。欄を横に並べるか縦に積むかが変わる幅も、この中にある。
const widthRanges = [
  { from: 360, to: 480, step: 4 },
  { from: 1024, to: 1440, step: 16 },
];

// choicesThatDoNotFit は、画面の選択欄の選択肢のうち、選んだときに欄の中に字が収まらないものを返す。
async function choicesThatDoNotFit(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const measuring = document.createElement("canvas").getContext("2d")!;
    const found: string[] = [];
    for (const select of document.querySelectorAll<HTMLSelectElement>("select")) {
      if (select.getClientRects().length === 0) continue;
      const style = getComputedStyle(select);
      measuring.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      // 右の余白には開く印が入るので、字はその手前までに収める。
      const room = select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      for (const option of select.options) {
        if (measuring.measureText(option.text).width > room) found.push(`${window.innerWidth}px ${select.getAttribute("aria-label") ?? ""}: ${option.text}`);
      }
    }
    return found;
  });
}

for (const language of ["en", "ja"] as const) {
  test(`画面の幅を変えても、ターミナルの表示の設定の選択欄は、どの選択肢を選んでも字が欄に収まる（${language}）`, async ({ page, installation }) => {
    await openApplication(page, installation);
    await installation.write("sshc/metadata.json", JSON.stringify({ schemaVersion: metadataSchemaVersion, settings: { language }, presets: [{ id: "default" }] }));
    const found: string[] = [];
    for (const { from, to, step } of widthRanges) {
      await page.setViewportSize({ width: from, height: 900 });
      await page.goto(new URL("/settings/terminal", page.url()).href);
      await expect(page.locator('[data-setting="background-fit"] select')).toHaveCount(2);
      for (let width = from; width <= to; width += step) {
        await page.setViewportSize({ width, height: 900 });
        found.push(...await choicesThatDoNotFit(page));
      }
    }
    expect(found).toEqual([]);
  });
}
