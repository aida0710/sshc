import type { Page } from "@playwright/test";
import { choicesThatDoNotFit } from "./support/choiceFit";
import { expect, openApplication, test } from "./support/environment";
import { metadataSchemaVersion } from "./support/settings";

// 測る画面の幅の範囲。スマホの幅（大きい字で、縦向きから横向きまで）と、PC で編集の欄が狭いあいだ。追加の欄を
// 横に並べるか縦に積むかが変わる幅も、この中にある。
const widthRanges = [
  { from: 360, to: 760, step: 8 },
  { from: 1024, to: 1600, step: 16 },
];

const tabNames = { en: "Advanced", ja: "転送・その他" } as const;

// wrappedHeadings は、保存したポート転送の表の見出しのうち、2行に折れているものを返す。狭い幅で「種類」の下に
// 並べる「待ち受け」は別の要素なので、折れた見出しには数えない。
async function wrappedHeadings(page: Page): Promise<string[]> {
  return page.locator("thead th").evaluateAll((headings) => headings.flatMap((heading) => {
    const text = heading.firstChild;
    if (text === null || heading.getClientRects().length === 0) return [];
    const range = document.createRange();
    range.selectNodeContents(text);
    const lines = new Set([...range.getClientRects()].map((line) => Math.round(line.top)));
    return lines.size > 1 ? [`${window.innerWidth}px 見出し: ${text.textContent ?? ""}`] : [];
  }));
}

for (const language of ["en", "ja"] as const) {
  test(`画面の幅を変えても、ポート転送の追加の欄は、どの種類の名前も、入力した転送先も切れず、表の見出しは1行に収まる（${language}）`, async ({ page, installation }) => {
    await openApplication(page, installation);
    await installation.write("sshc/metadata.json", JSON.stringify({ schemaVersion: metadataSchemaVersion, settings: { language }, presets: [{ id: "default" }] }));
    const config = await installation.read("config");
    expect(config).toContain("Host bastion\n");
    await installation.write("config", config.replace("Host bastion\n", "Host bastion\n  LocalForward 18080 127.0.0.1:5432\n"));
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto(new URL("/connections", page.url()).href);
    await page.getByRole("button", { name: "bastion", exact: true }).click();
    await page.getByRole("tab", { name: tabNames[language], exact: true }).click();
    const destination = page.getByPlaceholder("127.0.0.1:5432");
    await destination.fill("127.0.0.1:5432");

    const found: string[] = [];
    for (const { from, to, step } of widthRanges) {
      for (let width = from; width <= to; width += step) {
        await page.setViewportSize({ width, height: 900 });
        found.push(...await choicesThatDoNotFit(page), ...await wrappedHeadings(page));
        if (await destination.evaluate((input) => input.scrollWidth > input.clientWidth)) found.push(`${width}px 転送先`);
      }
    }
    expect(found).toEqual([]);
  });
}
