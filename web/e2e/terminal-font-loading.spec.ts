import type { Page } from "@playwright/test";
import { expect, openApplication, openLocalShell, test } from "./support/environment";
import { standardPresetMetadata } from "./support/settings";
import { maxTerminalUnusedHeightPx, terminalDrawingRects, terminalKeyboard, waitForTerminalLayout } from "./support/terminal";
import { expectTerminalPTYSize, watchTerminalStream } from "./support/terminalStream";

type Clip = { x: number; y: number; width: number; height: number };

function nextFrames(page: Page) {
  return page.evaluate(() => new Promise((drawn) => { requestAnimationFrame(() => requestAnimationFrame(drawn)); }));
}

// screenshot は、clip の画像を返す。page.screenshot はフォントを待つので、フォントを止めているテストでは使えない。
async function screenshot(page: Page, clip: Clip): Promise<string> {
  const browserSession = await page.context().newCDPSession(page);
  const { data } = await browserSession.send("Page.captureScreenshot", { clip: { ...clip, scale: 1 } });
  await browserSession.detach();
  return data;
}

// Both renderers must measure the loaded font consistently at fractional DPI.
test.use({ launchOptions: { args: [] }, viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1.1 });
for (const webgl of [true, false]) {
  test(`uses the same rows after delayed font loading as a new shell (${webgl ? "WebGL" : "DOM"})`, async ({ page, installation }) => {
    await installation.write("sshc/metadata.json", standardPresetMetadata({ terminal: { webgl, appearance: { font: "jetbrains-mono" } } }));
    let releaseFont!: () => void;
    const fontReady = new Promise<void>((done) => { releaseFont = done; });
    await page.route("**/fonts/JetBrainsMono-*.woff2", async (route) => {
      await fontReady;
      await route.continue();
    });
    const observed = watchTerminalStream(page);
    try {
      await openApplication(page, installation);
      await openLocalShell(page);
      await expect(terminalKeyboard(page)).toBeAttached();
      await expect.poll(() => observed.sizes.length).toBeGreaterThan(0);
      releaseFont();
      await page.evaluate(async () => {
        await document.fonts.load('13px "JetBrains Mono"');
        await document.fonts.ready;
      });
      await waitForTerminalLayout(page);
      // A command response also verifies that the PTY received the refit.
      await expectTerminalPTYSize(page, observed);
      const loaded = observed.sizes.at(-1)!;
      const drawing = await terminalDrawingRects(page);
      expect(drawing.screen.y + drawing.screen.height).toBeLessThanOrEqual(drawing.host.y + drawing.host.height);
      expect(drawing.host.height - drawing.screen.height).toBeLessThan(maxTerminalUnusedHeightPx);
      if (process.env.SSHC_VISUAL_DIR !== undefined) {
        await page.screenshot({ path: `${process.env.SSHC_VISUAL_DIR}/font-${webgl ? "webgl" : "dom"}-fixed.png` });
      }
      await terminalKeyboard(page).focus();
      await page.keyboard.type("exit");
      await page.keyboard.press("Enter");
      await expect(page.getByRole("region", { name: /^Terminal for / }).locator("[data-offline-notice]")).toContainText("Session ended");
      const priorFits = observed.sizes.length;
      await openLocalShell(page);
      await expect.poll(() => observed.sizes.length).toBeGreaterThan(priorFits);
      expect(observed.sizes.at(-1)).toEqual(loaded);
      await expectTerminalPTYSize(page, observed);
    } finally { releaseFont(); }
  });
}

// Android has no text font with these symbols. The browser fetches the bundled one when a symbol is first drawn, and
// WebGL's texture atlas would keep what it drew until then.
for (const webgl of [true, false]) {
  test(`draws the symbols again once their font arrives (${webgl ? "WebGL" : "DOM"})`, async ({ page, installation }) => {
    await installation.write("sshc/metadata.json", standardPresetMetadata({ terminal: { webgl } }));
    let releaseFont!: () => void;
    const fontReady = new Promise<void>((done) => { releaseFont = done; });
    await page.route("**/fonts/SshcTerminalSymbols.woff2", async (route) => {
      await fontReady;
      await route.continue();
    });
    const observed = watchTerminalStream(page);
    try {
      await openApplication(page, installation);
      await openLocalShell(page);
      await expect(terminalKeyboard(page)).toBeAttached();
      await expect.poll(() => observed.output()).toMatch(/[$#%>]/);
      await terminalKeyboard(page).focus();
      // The stream says when the symbols are on the screen, in a renderer that has no rows to read. Only the output
      // holds "symbols-printed": the line typed holds its %s.
      await page.keyboard.type("clear; printf '\\342\\217\\265\\342\\217\\265 symbols-%s\\n' printed");
      await page.keyboard.press("Enter");
      await expect.poll(() => observed.output()).toContain("symbols-printed");
      await nextFrames(page);
      const drawing = await terminalDrawingRects(page);
      // The top row only: the cursor below it blinks.
      const symbols = { x: drawing.screen.x, y: drawing.screen.y, width: 60, height: 16 };
      const beforeFont = await screenshot(page, symbols);

      releaseFont();
      await page.evaluate(async () => { await document.fonts.load('16px "sshc Terminal Symbols"', "\u23F5"); });
      await nextFrames(page);

      await expect.poll(() => screenshot(page, symbols)).not.toBe(beforeFont);
    } finally { releaseFont(); }
  });
}

// 太字のファイルは、太字を初めて描くときにブラウザが読み始める。読み終える前に描いた字の絵が WebGL に残ると、
// 太字だけが別のフォントのままになる。
test("太字のファイルが遅れて届いても、再読み込みしたターミナルと同じ字で描く", async ({ page, installation }) => {
  await installation.write("sshc/metadata.json", standardPresetMetadata({ terminal: { webgl: true, appearance: { font: "jetbrains-mono" } } }));
  let releaseFont!: () => void;
  const fontReady = new Promise<void>((done) => { releaseFont = done; });
  await page.route("**/fonts/JetBrainsMono-Bold.woff2", async (route) => {
    await fontReady;
    await route.continue();
  });
  const observed = watchTerminalStream(page);
  try {
    await openApplication(page, installation);
    await openLocalShell(page);
    await expect(terminalKeyboard(page)).toBeAttached();
    await expect.poll(() => observed.output()).toMatch(/[$#%>]/);
    await terminalKeyboard(page).focus();
    await page.keyboard.type("clear; printf '\\033[1mBold agR 0O %s\\033[0m\\n' printed");
    await page.keyboard.press("Enter");
    await expect.poll(() => observed.output()).toContain("0O printed");
    await nextFrames(page);
    const { screen } = await terminalDrawingRects(page);
    // カーソルが点滅する2行目を避け、1行目だけを撮る。
    const boldRow = { x: screen.x, y: screen.y, width: 160, height: 14 };
    const beforeFont = await screenshot(page, boldRow);

    releaseFont();
    await expect.poll(() => screenshot(page, boldRow)).not.toBe(beforeFont);
    await waitForTerminalLayout(page);
    const afterFont = await screenshot(page, boldRow);

    await page.getByRole("button", { name: "More terminal actions" }).click();
    await page.getByRole("menuitem", { name: "Reload terminal" }).click();
    await waitForTerminalLayout(page);
    await expect.poll(() => screenshot(page, boldRow)).toBe(afterFont);
  } finally { releaseFont(); }
});
