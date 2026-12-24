import { expect, type Locator, type Page } from "@playwright/test";


// The terminals on the screen, not the ones of sessions kept hidden after
// they were left (data-split-view-kept), nor the one-row terminal of a VT320
// status line (data-terminal-status-line).
const SHOWN = ":not([data-split-view-kept] *):not([data-terminal-status-line] *)";
const ROOT = `.xterm${SHOWN}`;
const DRAWN_ROWS = `.xterm-rows${SHOWN}`;
const SCREEN = `.xterm-screen${SHOWN}`;
const KEYBOARD = `.xterm-helper-textarea${SHOWN}`;
const SELECTION = `.xterm-selection${SHOWN} div`;
const VIEWPORT = `.xterm-viewport${SHOWN}`;
const SCROLLBAR_SLIDER = `.xterm-scrollable-element${SHOWN} > .xterm-scrollbar.xterm-vertical > .xterm-slider`;
const SCROLLBARS = `.xterm-scrollable-element${SHOWN} > .xterm-scrollbar`;
// The canvas beside the scrollbar that xterm draws the marks of commands and search matches on.
const OVERVIEW_RULER = ".xterm-decoration-overview-ruler";
// programStatusCommand は、シェルで打つと、プログラムの状態の報告（OSC 7501、fields は state=working など）を
// 出すコマンドである。POSIX のシェルの printf の書き方。
export function programStatusCommand(fields: string): string {
  return `printf '\\033]7501;${fields}\\033\\\\'`;
}

// reportProgramWorking は、表示しているシェルに、Claude Code が作業中だと報告させ、サイドバーの行がそれを言うまで
// 待つ。作業中のセッションを閉じる前の確認を出すのに使う。
export async function reportProgramWorking(page: Page): Promise<void> {
  await terminalKeyboard(page).focus();
  await page.keyboard.type(programStatusCommand("state=working:app=claude-code"));
  await page.keyboard.press("Enter");
  await expect(page.locator('[id^="session-status-"]').filter({ hasText: "Working" })).toHaveCount(1, { timeout: 15_000 });
}

// These fit tests use 13px fonts: allow the 16px padding and one rounded row.
export const maxTerminalUnusedHeightPx = 40;
export async function waitForTerminalLayout(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await document.fonts.ready;
    // Font application, renderer layout and ResizeObserver's queued fit each
    // need a frame before the browser's final dimensions can be asserted.
    const layoutFrames = 3;
    for (let frame = 0; frame < layoutFrames; frame++) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }
  });
}
// xterm のスクロールバーは、中身が動いたときとポインターが上にあるときに出て、800ms かけて消える（xterm.css の
// xterm-fade）。ドキュメントに載せる画像に写らないよう、撮る前にポインターを画面の端へ外し、画面に出ているものが
// すべて消えきるのを待つ。分割表示から外して隠したターミナルのスクロールバーは、出ていたときの不透明さのまま残るので
// 見ない。
export async function hideTerminalScrollbars(page: Page): Promise<void> {
  await page.mouse.move(0, 0);
  await page.waitForFunction(
    (selector) => Array.from(document.querySelectorAll(selector))
      .filter((scrollbar) => scrollbar.checkVisibility())
      .every((scrollbar) => getComputedStyle(scrollbar).opacity === "0"),
    SCROLLBARS,
  );
}
// terminalScrollbarWidth は、画面に出ている最初のターミナルの縦のスクロールバーの幅（px）。隠す設定のときは、xterm.js
// が幅を 0 にする。
export function terminalScrollbarWidth(page: Page): Promise<number> {
  return page.locator(`${SCROLLBARS}.xterm-vertical`).first().evaluate((scrollbar) => scrollbar.getBoundingClientRect().width);
}
// drawnRowHeight は、DOM のレンダラーが描いた1行目の高さ（px）。
export function drawnRowHeight(page: Page): Promise<number> {
  return page.locator(`${DRAWN_ROWS} > div`).first().evaluate((row) => row.getBoundingClientRect().height);
}
// drawnFontFamily は、DOM のレンダラーが行を描くフォントの並び（CSS の font-family）。
export function drawnFontFamily(page: Page): Promise<string> {
  return page.locator(DRAWN_ROWS).first().evaluate((rows) => getComputedStyle(rows).fontFamily);
}
// terminalPadding は、字の周りの余白（px。左の余白で測る）。
export function terminalPadding(page: Page): Promise<number> {
  return page.locator(ROOT).first().evaluate((root) => Number.parseFloat(getComputedStyle(root).paddingLeft));
}
export function terminalRoot(page: Page): Locator {
  return page.locator(ROOT);
}
// mountedTerminals is every terminal on the page, the ones kept hidden after their sessions were left included.
export function mountedTerminals(page: Page): Locator {
  return page.locator(".xterm:not([data-terminal-status-line] *)");
}
export function drawnRows(page: Page): Locator {
  return page.locator(DRAWN_ROWS);
}
// shownText is the terminal's rows joined without breaks, so a line that wraps reads as it was typed.
export async function shownText(page: Page): Promise<string> {
  const rows = await drawnRows(page).locator(":scope > div").allTextContents();
  return rows.join("").replace(/ /gu, " ");
}
// drawnRowsIn is each row xterm draws inside container, such as one pane of a split.
export function drawnRowsIn(container: Locator): Locator {
  return container.locator(`${DRAWN_ROWS} > div`);
}
export function drawnSpan(page: Page, text: string): Locator {
  return page.locator(`${DRAWN_ROWS} span`, { hasText: text });
}
// drawnCursor は、DOM のレンダラーが描いたカーソルのセル。shape を渡すと、その形のカーソルだけを指す。
export function drawnCursor(page: Page, shape?: "block" | "bar" | "underline"): Locator {
  return page.locator(`${DRAWN_ROWS} .xterm-cursor${shape === undefined ? "" : `.xterm-cursor-${shape}`}`);
}
// CURSOR_BLINKING は、点滅しているカーソルのセルに付くクラス。
export const CURSOR_BLINKING = /xterm-cursor-blink/;
export function terminalScreen(page: Page): Locator {
  return page.locator(SCREEN);
}
export function terminalCanvasCount(page: Page): Promise<number> {
  return page.locator(`${SCREEN} canvas`).count();
}
// markWebGLCanvases marks the canvases the terminal draws in, so that a test can tell later whether they are the same
// ones or were built again. It returns the marked canvases still on the page.
export async function markWebGLCanvases(page: Page, mark: string): Promise<Locator> {
  await page.locator(`${SCREEN} canvas`).evaluateAll((nodes, value) => nodes.forEach((node) => node.setAttribute("data-e2e-mark", value)), mark);
  return page.locator(`${SCREEN} canvas[data-e2e-mark='${mark}']`);
}
export function terminalKeyboard(container: Page | Locator): Locator {
  return container.locator(KEYBOARD);
}
export function terminalScrollbarSlider(page: Page): Locator {
  return page.locator(SCROLLBAR_SLIDER);
}
export function terminalOverviewRuler(page: Page): Locator {
  return page.locator(OVERVIEW_RULER).first();
}
export function selectionMarks(page: Page): Locator {
  return page.locator(SELECTION);
}
export function drawnRowCount(page: Page): Promise<number> {
  return page.locator(DRAWN_ROWS).evaluate((node) => node.children.length);
}
export function drawnRowFont(page: Page): Promise<{
  fontFamily: string;
  fontSize: string;
  letterSpacing: string;
}> {
  return page.locator(DRAWN_ROWS).evaluate((node) => {
    const style = getComputedStyle(node as HTMLElement);
    return {
      fontFamily: style.fontFamily,
      fontSize: style.fontSize,
      letterSpacing: style.letterSpacing,
    };
  });
}
// drawnFontSizeIn は、container（分割の1つのペインなど）の中のターミナルが描いている字の大きさ（px）である。
export async function drawnFontSizeIn(container: Locator): Promise<number> {
  return Number.parseFloat(await container.locator(DRAWN_ROWS).evaluate((node) => getComputedStyle(node as HTMLElement).fontSize));
}
export function screenRect(page: Page): Promise<{ x: number; y: number; width: number; height: number }> {
  return page.locator(SCREEN).evaluate((node) => {
    const box = node.getBoundingClientRect();
    return { x: box.x, y: box.y, width: box.width, height: box.height };
  });
}
type Rectangle = { x: number; y: number; width: number; height: number };
// shownFirstRowRects は、表示しているターミナルの1行目の行と、それを囲む host（[data-terminal-host]）と、host を囲む
// ターミナルの枠（線を含む）の、画面の上の矩形である。
export function shownFirstRowRects(page: Page): Promise<{ row: Rectangle; host: Rectangle; frame: Rectangle }> {
  return page.locator(DRAWN_ROWS).filter({ visible: true }).first().evaluate((rows) => {
    const host = rows.closest("[data-terminal-host]");
    if (host === null || host.parentElement === null || rows.firstElementChild === null) throw new Error("terminal rows have no host or no row");
    const rectangle = (element: Element) => {
      const box = element.getBoundingClientRect();
      return { x: box.x, y: box.y, width: box.width, height: box.height };
    };
    return { row: rectangle(rows.firstElementChild), host: rectangle(host), frame: rectangle(host.parentElement) };
  });
}
export function terminalFitRects(page: Page): Promise<{
  root: { x: number; y: number; width: number; height: number };
  host: { x: number; y: number; width: number; height: number };
}> {
  return page.locator(ROOT).evaluate((node) => {
    const rectangle = (element: Element) => {
      const box = element.getBoundingClientRect();
      return { x: box.x, y: box.y, width: box.width, height: box.height };
    };
    return { root: rectangle(node), host: rectangle(node.parentElement!) };
  });
}
export function terminalDrawingRects(page: Page): Promise<{
  screen: { x: number; y: number; width: number; height: number };
  host: { x: number; y: number; width: number; height: number };
}> {
  return page.locator(SCREEN).evaluate((screen) => {
    const host = screen.closest("[data-terminal-host]");
    if (host === null) throw new Error("terminal screen has no host");
    const rectangle = (element: Element) => {
      const box = element.getBoundingClientRect();
      return { x: box.x, y: box.y, width: box.width, height: box.height };
    };
    return { screen: rectangle(screen), host: rectangle(host) };
  });
}
export function loseTerminalWebGLContext(page: Page): Promise<boolean> {
  return page.locator(SCREEN).evaluate((screen) => {
    for (const canvas of screen.querySelectorAll("canvas")) {
      const context = canvas.getContext("webgl2") ?? canvas.getContext("webgl");
      const extension = context?.getExtension("WEBGL_lose_context");
      if (extension !== null && extension !== undefined) {
        extension.loseContext();
        return true;
      }
    }
    return false;
  });
}
export function terminalHostBottomOverflow(container: Locator): Promise<number> {
  return container.locator(ROOT).evaluate((node) => {
    const host = node.closest("[data-terminal-host]");
    if (host === null) return Number.POSITIVE_INFINITY;
    return node.getBoundingClientRect().bottom - host.getBoundingClientRect().bottom;
  });
}
export function viewportBackground(page: Page): Promise<string> {
  return page.locator(VIEWPORT).evaluate((node) => getComputedStyle(node as HTMLElement).backgroundColor);
}
export function outsideTerminal(node: Locator): Promise<boolean> {
  return node.evaluate((element, root) => element.closest(root) === null, ROOT);
}
export async function markTerminal(page: Page, mark: string): Promise<Locator> {
  await page.locator(ROOT).first().evaluate((node, value) => node.setAttribute("data-e2e-mark", value), mark);
  return page.locator(`${ROOT}[data-e2e-mark='${mark}']`);
}
export function surfaceToken(page: Page, name: string): Promise<string> {
  return page.locator(ROOT).evaluate((node, token) => {
    const box = (node as HTMLElement).parentElement!;
    return getComputedStyle(box).getPropertyValue(token).trim();
  }, name);
}
export function surfaceBackgroundImage(page: Page): Promise<string> {
  return page.locator(ROOT).evaluate((node) => {
    const box = (node as HTMLElement).parentElement!;
    return getComputedStyle(box).backgroundImage;
  });
}

// Counts drawn pixels on the inline image layers (one above the text and, for
// kitty images placed under it, one below), so a missing or blank image reads
// as zero.
export function drawnImagePixels(page: Page): Promise<number> {
  return page.evaluate((shown) => {
    let drawn = 0;
    for (const layer of document.querySelectorAll<HTMLCanvasElement>(`canvas[class*='xterm-image-layer']${shown}`)) {
      const context = layer.getContext("2d");
      if (context === null || layer.width === 0 || layer.height === 0) continue;
      const pixels = context.getImageData(0, 0, layer.width, layer.height).data;
      for (let index = 3; index < pixels.length; index += 4) if ((pixels[index] ?? 0) > 0) drawn += 1;
    }
    return drawn;
  }, SHOWN);
}

// placeholderImageBox は、置き場所文字の所に描かれた kitty の画像の範囲を、ターミナルの左上からの画素で返す。何も
// 描かれていなければ null。
export function placeholderImageBox(page: Page): Promise<{ left: number; top: number; right: number; bottom: number } | null> {
  return page.locator(SCREEN).evaluate((screen) => {
    const canvas = screen.querySelector<HTMLCanvasElement>("canvas.sshc-kitty-placeholder-images");
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return null;
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    const columns: number[] = [];
    const rows: number[] = [];
    for (let index = 0; index < canvas.width * canvas.height; index += 1) {
      if (data[index * 4 + 3] === 0) continue;
      columns.push(index % canvas.width);
      rows.push(Math.floor(index / canvas.width));
    }
    if (columns.length === 0) return null;
    const minimum = (values: number[]) => values.reduce((least, value) => Math.min(least, value));
    const maximum = (values: number[]) => values.reduce((most, value) => Math.max(most, value));
    return { left: minimum(columns), top: minimum(rows), right: maximum(columns) + 1, bottom: maximum(rows) + 1 };
  });
}

// The left edge in pixels of the first `character` on each drawn row, for the
// first `rows` rows that contain it. Only the DOM renderer draws rows as text.
export function drawnCharacterColumns(page: Page, character: string, rows: number): Promise<number[]> {
  return page.evaluate(({ character, rows, drawnRows }) => {
    const lefts: number[] = [];
    for (const row of document.querySelectorAll(`${drawnRows} > div`)) {
      const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        const at = node.textContent?.indexOf(character) ?? -1;
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + character.length);
        lefts.push(Math.round(range.getBoundingClientRect().left));
        break;
      }
      if (lefts.length === rows) break;
    }
    return lefts;
  }, { character, rows, drawnRows: DRAWN_ROWS });
}
