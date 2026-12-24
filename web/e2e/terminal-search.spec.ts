import type { Locator, Page } from "@playwright/test";
import { playTerminal } from "./support/engineTerminal";
import { chooseTheme, expect, type Installation, openApplication, openSection, test } from "./support/environment";
import { drawnRowCount, drawnRows, selectionMarks } from "./support/terminal";

const matchedLines = 12;

// everyLineMatches は、どの行にも pelican がある出力である。
const everyLineMatches = Array.from({ length: matchedLines }, (_, line) => `${String(line + 1).padStart(2, "0")} pelican ready\r\n`).join("");

async function showTerminal(page: Page, installation: Installation): Promise<Locator> {
  await openApplication(page, installation);
  await openSection(page, "Terminal");
  return page.getByRole("region", { name: /^Terminal for / });
}

async function searchFor(screen: Locator, query: string): Promise<Locator> {
  await screen.getByRole("button", { name: "Find" }).click();
  return typeQuery(screen, query);
}

async function searchOnPhone(screen: Locator, query: string): Promise<Locator> {
  await screen.getByRole("button", { name: "More terminal actions" }).tap();
  await screen.page().getByRole("menuitem", { name: "Find", exact: true }).tap();
  return typeQuery(screen, query);
}

async function typeQuery(screen: Locator, query: string): Promise<Locator> {
  const field = screen.getByRole("textbox", { name: "Search terminal output" });
  await field.fill(query);
  await expect(field.locator("..").getByRole("status")).toHaveText(/^\d+\/\d+$/);
  return field;
}

// hiddenHeightOfMatch は、今の一致の行のうち、検索の帯の下か、ターミナルの区画の外（キーボードを開いて上へ滑らせた分）に
// あって見えない高さ（px）である。まだ描かれていなければ null。
async function hiddenHeightOfMatch(field: Locator): Promise<number | null> {
  // 検索は、今の一致を選択する。
  const match = await selectionMarks(field.page()).first().boundingBox();
  if (match === null) return null;
  return field.locator("..").evaluate((bar, { top, bottom }) => {
    const area = (bar as HTMLElement).offsetParent!.getBoundingClientRect();
    const cover = bar.getBoundingClientRect();
    const heightWithin = (box: DOMRect) => Math.max(0, Math.min(bottom, box.bottom) - Math.max(top, box.top));
    return Math.round(bottom - top - heightWithin(area) + heightWithin(cover));
  }, { top: match.y, bottom: match.y + match.height });
}

// colouredRows は、地に色が付いているマスのある行の数である。
function colouredRows(page: Page): Promise<number> {
  return drawnRows(page).locator("> div").evaluateAll((rows) => rows
    .filter((row) => [...row.querySelectorAll("span")].some((cell) => cell.style.backgroundColor !== "")).length);
}

test("検索を閉じると、一致した字に付けた色がどの行にも残らない", async ({ page, installation }) => {
  await playTerminal(page, everyLineMatches);
  const screen = await showTerminal(page, installation);
  await searchFor(screen, "pelican");
  await expect.poll(() => colouredRows(page)).toBe(matchedLines);

  // 今の一致が真ん中にあるときに、消し残しが起きていた。
  for (let step = 1; step <= matchedLines / 2; step += 1) await screen.getByRole("button", { name: "Next match" }).click();
  await screen.getByRole("button", { name: "Close search" }).click();

  await expect.poll(() => colouredRows(page)).toBe(0);
});

// matchContrasts は、一致した字の、字と地の色の差（WCAG の比）である。
function matchContrasts(page: Page): Promise<number[]> {
  return drawnRows(page).evaluate((rows) => {
    const luminance = (color: string) => {
      const [red, green, blue] = (color.match(/\d+/g) ?? []).slice(0, 3).map((value) => {
        const channel = Number(value) / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      }) as [number, number, number];
      return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    };
    return [...rows.querySelectorAll("span")].filter((cell) => cell.style.backgroundColor !== "").map((cell) => {
      const style = getComputedStyle(cell);
      const [darker, lighter] = [luminance(style.color), luminance(style.backgroundColor)].sort((first, second) => first - second) as [number, number];
      return (lighter + 0.05) / (darker + 0.05);
    });
  });
}

for (const theme of ["dark", "light"] as const) {
  test(`${theme} の配色で、一致した字が読める`, async ({ page, installation }) => {
    await playTerminal(page, everyLineMatches);
    await openApplication(page, installation);
    await chooseTheme(page, theme);
    await openSection(page, "Terminal");
    await searchFor(page.getByRole("region", { name: /^Terminal for / }), "pelican");
    await expect.poll(() => colouredRows(page)).toBe(matchedLines);

    expect(Math.min(...await matchContrasts(page))).toBeGreaterThanOrEqual(4.5);
  });
}

test.describe("スマホ", () => {
  test.use({ viewport: { width: 412, height: 842 }, hasTouch: true, isMobile: true });

  test("一致を順にたどると、今の一致はいつも検索の帯に隠れない", async ({ page, installation }) => {
    const lines = Array.from({ length: 200 }, (_, line) => `${String(line + 1).padStart(3, "0")} ${line % 3 === 0 ? "pelican" : "dunlin"} ready\r\n`).join("");
    await playTerminal(page, lines);
    const field = await searchOnPhone(await showTerminal(page, installation), "pelican");
    const previous = field.locator("..").getByRole("button", { name: "Previous match" });

    // 1画面に収まる一致の数より多くさかのぼり、一致が画面の上の端に来るときを必ず通る。
    for (let step = 0; step < 20; step += 1) {
      await previous.tap();
      await expect.poll(() => hiddenHeightOfMatch(field)).toBe(0);
    }
  });

  for (const { screen, output } of [
    { screen: "スクロールバックの無い画面", output: "\r\n01 pelican ready\r\n02 dunlin ready\r\n" },
    { screen: "全画面のプログラムの画面", output: "\x1b[?1049h\x1b[2;1H01 pelican ready\x1b[3;1H02 dunlin ready" },
  ]) {
    test(`${screen}では、上の行の一致も検索の帯に隠れない`, async ({ page, installation }) => {
      await playTerminal(page, output);
      const field = await searchOnPhone(await showTerminal(page, installation), "pelican");

      await expect.poll(() => hiddenHeightOfMatch(field)).toBe(0);
    });
  }

  test("検索を開いたあとにキーボードが上がって行が減っても、今の一致は替わらず、見えたままになる", async ({ page, installation }) => {
    const lines = Array.from({ length: 200 }, (_, line) => `${String(line + 1).padStart(3, "0")} ${line % 40 === 0 ? "pelican" : "dunlin"} ready\r\n`).join("");
    await playTerminal(page, lines);
    const field = await searchOnPhone(await showTerminal(page, installation), "pelican");
    const previous = field.locator("..").getByRole("button", { name: "Previous match" });
    const count = field.locator("..").getByRole("status");
    for (let step = 0; step < 3; step += 1) await previous.tap();
    await expect(count).toHaveText("3/5");
    await expect.poll(() => hiddenHeightOfMatch(field)).toBe(0);
    const rows = await drawnRowCount(page);

    // エミュレートしたスマホはキーボードを出さないので、出したときの高さに画面を縮める。
    await page.setViewportSize({ width: 412, height: 500 });
    await expect.poll(() => drawnRowCount(page)).toBeLessThan(rows);

    await expect.poll(() => hiddenHeightOfMatch(field)).toBe(0);
    await expect(count).toHaveText("3/5");
    await previous.tap();
    await expect(count).toHaveText("2/5");
    await expect.poll(() => hiddenHeightOfMatch(field)).toBe(0);
  });
});
