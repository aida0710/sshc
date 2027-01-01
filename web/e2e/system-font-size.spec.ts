import type { Locator, Page } from "@playwright/test";
import { expect, openApplication, openLocalShell, test } from "./support/environment";
import { saveEverything } from "./support/saveBar";
import { enlargeText } from "./support/systemFontSize";
import { drawnRows, drawnRowsIn, terminalKeyboard } from "./support/terminal";

// Android の［フォントサイズ］で選べる拡大のうち、キーの字が標準の大きさでは収まらなくなる 1.3 と、いちばん大きい 2。
const enlargements = [1.3, 2];
const phoneWidths = [360, 412];

// overflowingKeys は、キーの字のうち、キーの地の幅に収まらないものを返す。
function overflowingKeys(keys: Locator): Promise<string[]> {
  return keys.evaluateAll((buttons) => buttons.flatMap((button) => {
    const name = document.createTreeWalker(button, NodeFilter.SHOW_TEXT).nextNode();
    if (name === null) return [];
    const letters = document.createRange();
    letters.selectNodeContents(name);
    const width = letters.getBoundingClientRect().width;
    return width > button.clientWidth ? [`${button.textContent}: ${Math.round(width)}px in ${button.clientWidth}px`] : [];
  }));
}

for (const width of phoneWidths) for (const factor of enlargements) {
  test(`OSのフォントサイズを${factor}倍にしても、幅${width}pxのスマホで、キーバーのキーの字はキーに収まる`, async ({ page, installation }) => {
    await openApplication(page, installation);
    await openLocalShell(page);
    await page.setViewportSize({ width, height: 800 });
    const keyBar = page.getByLabel("On-screen keys", { exact: true });
    await keyBar.getByRole("button", { name: "Extra keys", exact: true }).click();
    await expect(keyBar.getByRole("button", { name: "Page Up", exact: true })).toBeVisible();
    await enlargeText(page, factor);
    expect(await overflowingKeys(keyBar.getByRole("button"))).toEqual([]);

    await page.goto(new URL("/settings/keybar", page.url()).href);
    const arranged = page.locator("[data-key-bar-preview] button");
    await expect(arranged.first()).toBeVisible();
    await enlargeText(page, factor);
    expect(await overflowingKeys(arranged)).toEqual([]);
  });
}

// 名前に付けられる上限の8文字。全角の字は、半角の字のおよそ2倍の幅になる。
const longestKeyNames = ["git pull", "ログを表示します"];

// makeKey は、キーバーの設定で、選んでいるキーの後ろ（選んでいなければ、いつも出す段の最後）にカスタムキーを置く。
async function makeKey(page: Page, name: string): Promise<void> {
  await page.getByRole("button", { name: "Make a key", exact: true }).click();
  const making = page.getByRole("dialog", { name: "Your own key" });
  await making.getByLabel("Text on the key").fill(name);
  await making.getByLabel("What it sends").fill("uptime");
  await making.getByRole("button", { name: "Add", exact: true }).click();
  await expect(making).toHaveCount(0);
}

test("上限の8文字の名前を付けたキーは、OSのフォントサイズが標準でも2倍でも、名前が全部見える", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openLocalShell(page);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(new URL("/settings/keybar", page.url()).href);
  for (const name of longestKeyNames) await makeKey(page, name);
  // 「…」の中にも置く。
  await page.getByRole("group", { name: "Behind 「…」", exact: true }).getByRole("button", { name: "Alt", exact: true }).click();
  for (const name of longestKeyNames) await makeKey(page, name);
  const arranged = page.locator("[data-key-bar-preview] button");
  for (const name of longestKeyNames) await expect(arranged.filter({ hasText: name })).toHaveCount(2);
  expect(await overflowingKeys(arranged)).toEqual([]);
  await saveEverything(page);

  await page.getByRole("navigation", { name: "Quick navigation" }).getByRole("link", { name: "Terminal", exact: true }).click();
  const keyBar = page.getByLabel("On-screen keys", { exact: true });
  await keyBar.getByRole("button", { name: "Extra keys", exact: true }).click();
  for (const name of longestKeyNames) await expect(keyBar.getByRole("button", { name, exact: true })).toHaveCount(2);
  expect(await overflowingKeys(keyBar.getByRole("button"))).toEqual([]);
  await enlargeText(page, 2);
  expect(await overflowingKeys(keyBar.getByRole("button"))).toEqual([]);

  await page.goto(new URL("/settings/keybar", page.url()).href);
  for (const name of longestKeyNames) await expect(arranged.filter({ hasText: name })).toHaveCount(2);
  await enlargeText(page, 2);
  expect(await overflowingKeys(arranged)).toEqual([]);
});

test("OSのフォントサイズが標準なら、キーの字の大きさは、キーの幅によらず変わらない", async ({ page, installation }) => {
  await openApplication(page, installation);
  await openLocalShell(page);
  const escape = page.getByLabel("On-screen keys", { exact: true }).getByText("Esc", { exact: true });
  for (const width of phoneWidths) {
    await page.setViewportSize({ width, height: 800 });
    await expect(escape).toBeVisible();
    expect(await escape.evaluate((element) => getComputedStyle(element).fontSize)).toBe("12px");
  }
});

// textSizeOn は、CSS で決めた字の大きさと行の高さ（px）を返す。WebView は、この値に拡大率を掛けて描く。
function textSizeOn(text: Locator): Promise<{ fontSize: number; lineHeight: number }> {
  return text.evaluate((element) => {
    const { fontSize, lineHeight } = getComputedStyle(element);
    return { fontSize: parseFloat(fontSize), lineHeight: parseFloat(lineHeight) };
  });
}

function setSystemTextScale(page: Page, factor: number): Promise<void> {
  return page.evaluate((factor) => document.documentElement.style.setProperty("--system-text-scale", String(factor)), factor);
}

test.describe("ターミナルのマスに重ねる字", () => {
  // 指で選ぶための層を出す。
  test.use({ hasTouch: true });

  // マスの大きさはキャンバスで測った字から決まり、OS のフォントサイズでは変わらない。WebGL を使わない設定、背景の画像、
  // ステータス行では、行を文書の字で描く。
  test("OSのフォントサイズを2倍にしても、ターミナルの行、ステータス行、指で選ぶ層の字は、マスの大きさのままになる", async ({ page, installation }) => {
    test.skip(process.platform === "win32", "printf escape sequences are POSIX shell syntax");
    await openApplication(page, installation);
    await openLocalShell(page);
    await expect(drawnRows(page).first()).toContainText(/[$#%>]/, { timeout: 20_000 });
    await terminalKeyboard(page).focus();
    await page.keyboard.type("printf '\\033[2$~\\033[1$}%s-%s\\033[0$}' status line");
    await page.keyboard.press("Enter");
    const statusLine = drawnRowsIn(page.locator("[data-terminal-status-line]"));
    await expect(statusLine).toContainText("status-line");

    const cellText = [drawnRowsIn(page.locator("[data-terminal-host]")).first(), statusLine.locator("span").first(), statusLine, page.locator(".sshc-select-overlay")];
    const standard = await Promise.all(cellText.map(textSizeOn));
    await setSystemTextScale(page, 2);
    const halved = await Promise.all(cellText.map(textSizeOn));
    expect(halved).toEqual(standard.map(({ fontSize, lineHeight }) => ({ fontSize: fontSize / 2, lineHeight: lineHeight / 2 })));
  });
});
