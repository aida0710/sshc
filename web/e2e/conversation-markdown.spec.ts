import type { Locator, Page } from "@playwright/test";
import { openShellAsClaudeCode, reply, serveConversation, showChatAlone } from "./support/claudeCodeConversation";
import { expect, openApplication, test, type Installation } from "./support/environment";

const phoneScreen = { width: 412, height: 842 };

test.use({ viewport: { width: 1280, height: 800 }, hasTouch: true });

const manyColumns = [
  "| ファイル | 変えたこと | 前の並び順 | 今の並び順 | 確かめ方 |",
  "| --- | --- | --- | --- | --- |",
  "| `web/src/sftp/entryOrder.ts` | 種類を先に比べる | 名前だけ | フォルダを先に、同じ種類の中では名前順 | 単体テスト |",
].join("\n");
const fewColumns = ["| 検査 | 件数 | 結果 |", "| --- | --- | --- |", "| 単体テスト | 12 | 成功 |"].join("\n");

async function openChatOnPhone(page: Page, installation: Installation, text: string) {
  await serveConversation(page, [reply("a1", text)]);
  await openApplication(page, installation);
  await openShellAsClaudeCode(page, "state=idle");
  await page.setViewportSize(phoneScreen);
  await showChatAlone(page);
}

// textLines は、要素の中の文が何行に折り返しているかを数える。
function textLines(element: Locator): Promise<number> {
  return element.evaluate((cell) => {
    const range = document.createRange();
    range.selectNodeContents(cell);
    return new Set([...range.getClientRects()].map((rectangle) => Math.round(rectangle.bottom))).size;
  });
}

// swipeAcross は、本物のタッチで、要素の上を横に払う。
async function swipeAcross(page: Page, element: Locator, { from, to }: { from: number; to: number }) {
  const box = (await element.boundingBox())!;
  const y = box.y + box.height / 2;
  const client = await page.context().newCDPSession(page);
  const steps = 12;
  await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: from, y }] });
  for (let step = 1; step <= steps; step += 1) {
    await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from + ((to - from) * step) / steps, y }] });
  }
  await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await client.detach();
}

test("on a phone a table with many columns keeps its words readable and scrolls sideways under the finger", async ({ page, installation }) => {
  await openChatOnPhone(page, installation, manyColumns);
  const table = page.getByRole("log").getByRole("table");
  const frame = table.locator("..");
  await expect(table).toBeVisible();
  expect(await textLines(table.getByRole("cell", { name: "名前だけ" }))).toBe(1);
  expect(await textLines(table.getByRole("columnheader", { name: "今の並び順" }))).toBe(1);
  // 長い文の列は折り返すが、1行に7字は入る。
  expect(await textLines(table.getByRole("cell", { name: /^フォルダを先に/ }))).toBeLessThanOrEqual(3);
  await expect(table).toHaveCSS("font-size", "14px");

  const scrolled = () => frame.evaluate((element) => element.scrollLeft);
  await swipeAcross(page, frame, { from: 340, to: 80 });
  await expect.poll(scrolled).toBeGreaterThan(100);
  await swipeAcross(page, frame, { from: 80, to: 340 });
  await expect.poll(scrolled).toBe(0);
  await expect(page.locator("[data-app-navigation]")).toHaveAttribute("data-navigation-open", "false");
});

test("on a phone a short table keeps its natural width without scrolling", async ({ page, installation }) => {
  await openChatOnPhone(page, installation, fewColumns);
  const table = page.getByRole("log").getByRole("table");
  await expect(table).toBeVisible();
  const widths = await table.evaluate((element) => {
    const shown = element.getBoundingClientRect().width;
    const frame = element.parentElement!;
    // 列に最小の幅を付けない、文だけで決まる幅と比べる。
    for (const cell of element.querySelectorAll<HTMLElement>("th, td")) cell.style.minWidth = "0";
    return { shown, natural: element.getBoundingClientRect().width, scrolls: frame.scrollWidth > frame.clientWidth };
  });
  expect(widths).toEqual({ shown: widths.natural, natural: widths.natural, scrolls: false });
});

const alignedTable = ["| 検査 | 件数 | 結果 |", "| :--- | ---: | :---: |", "| 単体テスト | 1,204 | 成功 |"].join("\n");
const checklist = ["- [x] 失敗するテストを書く", "- [ ] 並び順を直す", "- 説明の文を直す"].join("\n");
const diffBlock = ["```diff", " export function compareEntries(left, right) {", "-  return byName(left, right);", "+  return byKind(left, right) || byName(left, right);", "", " }", "```"].join("\n");

// textStartSpread は、一覧の項目の、文の始まりの位置のずれ（px）である。チェックボックスは「・」の場所に置き、文の
// 始まりをほかの項目とそろえる。
function textStartSpread(items: Locator): Promise<number> {
  return items.evaluateAll((elements) => {
    const starts = elements.map((element) => {
      const range = document.createRange();
      range.selectNodeContents(element.lastChild!);
      return Math.round(range.getBoundingClientRect().left);
    });
    return Math.max(...starts) - Math.min(...starts);
  });
}

test("a reply's table follows its alignment, and a checklist shows a box instead of a bullet", async ({ page, installation }) => {
  await openChatOnPhone(page, installation, `${alignedTable}\n\n${checklist}`);
  const log = page.getByRole("log");
  for (const [name, alignment] of [["検査", "left"], ["件数", "right"], ["結果", "center"]] as const) {
    await expect(log.getByRole("columnheader", { name })).toHaveCSS("text-align", alignment);
  }
  for (const [name, alignment] of [["単体テスト", "left"], ["1,204", "right"], ["成功", "center"]] as const) {
    await expect(log.getByRole("cell", { name })).toHaveCSS("text-align", alignment);
  }
  const items = log.getByRole("listitem");
  await expect(items.nth(0)).toHaveCSS("list-style-type", "none");
  await expect(items.nth(0).getByRole("checkbox")).toBeChecked();
  await expect(items.nth(1)).toHaveCSS("list-style-type", "none");
  await expect(items.nth(1).getByRole("checkbox")).not.toBeChecked();
  await expect(items.nth(2)).toHaveCSS("list-style-type", "disc");
  expect(await textStartSpread(items)).toBeLessThanOrEqual(2);
});

test("a checklist under a numbered item also puts its boxes in place of the bullets", async ({ page, installation }) => {
  const underNumber = ["1. 直すもの", ...checklist.split("\n").map((line) => `   ${line}`)].join("\n");
  await openChatOnPhone(page, installation, underNumber);
  const items = page.getByRole("log").getByRole("listitem").getByRole("listitem");
  await expect(items).toHaveCount(3);
  expect(await textStartSpread(items)).toBeLessThanOrEqual(2);
});

test("a diff in a reply is coloured as in the permission card, and a code block is copied with one press", async ({ page, context, installation }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openChatOnPhone(page, installation, `${diffBlock}\n\n\`\`\`sh\nnpm test --prefix web\n\`\`\``);
  const log = page.getByRole("log");
  const colorOf = (text: string) => log.getByText(text).evaluate((element) => getComputedStyle(element).color);
  const tokenColor = (name: string) => page.evaluate((token) => {
    const sample = document.body.appendChild(document.createElement("span"));
    sample.style.color = `var(${token})`;
    const color = getComputedStyle(sample).color;
    sample.remove();
    return color;
  }, name);
  const copyButtons = log.getByRole("button", { name: "Copy code" });
  await expect(copyButtons).toHaveCount(2);
  expect(await colorOf("-  return byName(left, right);")).toBe(await tokenColor("--ui-danger"));
  expect(await colorOf("+  return byKind(left, right) || byName(left, right);")).toBe(await tokenColor("--ui-live"));

  for (const button of await copyButtons.all()) {
    const box = (await button.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  }
  await copyButtons.last().click();
  await expect(log.getByRole("button", { name: "Copied." })).toHaveCount(1);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("npm test --prefix web");
  await copyButtons.first().click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(diffBlock.split("\n").slice(1, -1).join("\n"));
});
