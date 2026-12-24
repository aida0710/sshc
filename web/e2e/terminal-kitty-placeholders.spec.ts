import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, openApplication, openLocalShell, test } from "./support/environment";
import { samplePNG } from "./support/images";
import { drawnCharacterColumns, loseTerminalWebGLContext, placeholderImageBox, terminalCanvasCount, terminalKeyboard, waitForTerminalLayout } from "./support/terminal";

// 置き場所文字を隠すことと、その上に画像を重ねることは、文字を描く側によって別々に壊れうる。WebGL から始める。
test.use({ launchOptions: { args: [] }, viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });

const imageId = 9920743;
const columns = 12;
const rows = 3;
// 行と列の番号 0〜11 を表す結合文字。
const marks = [0x305, 0x30d, 0x30e, 0x310, 0x312, 0x33d, 0x33e, 0x33f, 0x346, 0x34a, 0x34b, 0x34c];

// Claude Code が画像のサムネイルに送る形。データを分けて送って仮想の配置を作り、番号を表す色の置き場所文字を並べる。
function placeholderImage(): string {
  const data = samplePNG().toString("base64");
  const half = Math.floor(data.length / 8) * 4;
  const cells = Array.from({ length: rows }, (_, row) =>
    Array.from({ length: columns }, (_, column) => String.fromCodePoint(0x10eeee, marks[row]!, marks[column]!)).join(""));
  const color = [imageId >> 16, (imageId >> 8) & 0xff, imageId & 0xff].join(";");
  return [
    `\x1b_Ga=T,U=1,q=2,f=100,i=${imageId},c=${columns},r=${rows},p=1,m=1;${data.slice(0, half)}\x1b\\`,
    `\x1b_Gm=0,q=2;${data.slice(half)}\x1b\\`,
    ...cells.map((line) => `\x1b[38;2;${color}m${line}\x1b[39m|\n`),
    `${"x".repeat(columns)}|\n`,
  ].join("");
}

async function runInShell(page: Page, command: string) {
  await terminalKeyboard(page).focus();
  await page.keyboard.type(command);
  await page.keyboard.press("Enter");
}

async function drawnBox(page: Page) {
  await expect.poll(() => placeholderImageBox(page)).not.toBeNull();
  return (await placeholderImageBox(page))!;
}

test("置き場所文字の所にkittyの画像を描き、描き方・大きさ・位置が変わっても付いていく", async ({ page, installation }) => {
  test.skip(process.platform === "win32", "cat is POSIX shell syntax here");
  await writeFile(join(installation.home, "placeholder.txt"), placeholderImage());
  await writeFile(join(installation.home, "delete.txt"), `\x1b_Ga=d,d=I,i=${imageId},q=2\x1b\\`);
  await openApplication(page, installation);
  await openLocalShell(page);
  await expect.poll(() => terminalCanvasCount(page)).toBeGreaterThan(0);
  await waitForTerminalLayout(page);

  // 見本の画像は、左半分が赤、右半分が青の 2:1。12列×3行の枠はそれより少し縦長なので、幅いっぱいに描かれる。
  await runInShell(page, "cd ~ && clear && cat placeholder.txt");
  const first = await drawnBox(page);
  expect(first.left).toBe(0);
  expect((first.right - first.left) / (first.bottom - first.top)).toBeCloseTo(2, 0);

  await test.step("出力でスクロールすると、文字と一緒に上へ動く", async () => {
    await runInShell(page, "clear && seq 4 && cat placeholder.txt");
    await expect.poll(async () => (await placeholderImageBox(page))?.top ?? 0).toBeGreaterThan(first.top);
    const lowered = await drawnBox(page);
    await runInShell(page, "seq 100 | head -n $((LINES - 6))");
    await expect.poll(async () => (await placeholderImageBox(page))?.top ?? Number.POSITIVE_INFINITY).toBeLessThan(lowered.top);
  });

  await test.step("フォントを大きくすると、枠に合わせて大きくなる", async () => {
    await runInShell(page, "clear && cat placeholder.txt");
    await expect.poll(() => placeholderImageBox(page)).toEqual(first);
    await page.keyboard.press("Control+Equal");
    await page.keyboard.press("Control+Equal");
    await expect.poll(async () => (await placeholderImageBox(page))?.right ?? 0).toBeGreaterThan(first.right);
    await page.keyboard.press("Control+Digit0");
    await expect.poll(() => placeholderImageBox(page)).toEqual(first);
  });

  await test.step("DOMで描くようになっても、同じ所に出る", async () => {
    expect(await loseTerminalWebGLContext(page)).toBe(true);
    await expect.poll(async () => (await placeholderImageBox(page))?.right ?? 0).toBeGreaterThan(0);
    expect((await drawnBox(page)).top).toBeLessThanOrEqual(first.top + 1);
    await expect(page.getByRole("region", { name: /^Terminal for / })).not.toContainText("\u{10eeee}");
    // 置き場所文字は書体に無く、幅が1マスと違う。後ろの文字は、ふつうの文字の行と同じ列に並ぶ。
    await expect.poll(() => drawnCharacterColumns(page, "|", rows + 1)).toHaveLength(rows + 1);
    const edges = await drawnCharacterColumns(page, "|", rows + 1);
    expect(Math.max(...edges) - Math.min(...edges)).toBeLessThanOrEqual(1);
  });

  await test.step("開き直しても出て、消す命令で文字も残さず消える", async () => {
    await openLocalShell(page);
    await page.getByRole("list", { name: "Open sessions" }).getByRole("listitem").first().getByRole("button").first().click();
    await drawnBox(page);
    await runInShell(page, "cat delete.txt");
    await expect.poll(() => placeholderImageBox(page)).toBeNull();
  });
});

test("画像を読み込んでいるあいだにフォントを大きくしても、続きの出力が出る", async ({ page, installation }) => {
  test.skip(process.platform === "win32", "cat is POSIX shell syntax here");
  await writeFile(join(installation.home, "placeholder.txt"), placeholderImage());
  // 画像のデコードを、フォントを変え終わるまで待たせる。
  type HeldWindow = Window & { heldImages: () => number; releaseImages: () => void };
  await page.addInitScript(() => {
    const decode = window.createImageBitmap.bind(window);
    const waiting: (() => void)[] = [];
    const held = window as unknown as HeldWindow;
    let holding = true;
    held.heldImages = () => waiting.length;
    held.releaseImages = () => {
      holding = false;
      for (const release of waiting.splice(0)) release();
    };
    window.createImageBitmap = async (source: ImageBitmapSource) => {
      if (holding) await new Promise<void>((resolve) => waiting.push(resolve));
      return decode(source);
    };
  });
  await openApplication(page, installation);
  await openLocalShell(page);
  await waitForTerminalLayout(page);

  await runInShell(page, "cd ~ && clear && cat placeholder.txt");
  await expect.poll(() => page.evaluate(() => (window as unknown as HeldWindow).heldImages())).toBeGreaterThan(0);
  await page.keyboard.press("Control+Equal");
  await page.keyboard.press("Control+Equal");
  await waitForTerminalLayout(page);
  await page.evaluate(() => (window as unknown as HeldWindow).releaseImages());

  await drawnBox(page);
});
