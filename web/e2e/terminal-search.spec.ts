import type { Locator, Page } from "@playwright/test";
import { playTerminal } from "./support/engineTerminal";
import { expect, type Installation, openApplication, openSection, test } from "./support/environment";
import { currentSearchMatch, drawnRows } from "./support/terminal";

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

// hiddenUnderBar は、今の一致の行のうち、検索の帯の下に隠れている高さ（px）である。
async function hiddenUnderBar(field: Locator): Promise<number> {
  const match = await currentSearchMatch(field.page()).boundingBox();
  const bar = await field.locator("..").boundingBox();
  if (match === null || bar === null) throw new Error("the search shows no match");
  return Math.max(0, Math.min(match.y + match.height, bar.y + bar.height) - Math.max(match.y, bar.y));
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

test.describe("スマホ", () => {
  test.use({ viewport: { width: 412, height: 842 }, hasTouch: true, isMobile: true });

  test("一致を順にたどると、今の一致はいつも検索の帯より下に出る", async ({ page, installation }) => {
    const lines = Array.from({ length: 200 }, (_, line) => `${String(line + 1).padStart(3, "0")} ${line % 3 === 0 ? "pelican" : "dunlin"} ready\r\n`).join("");
    await playTerminal(page, lines);
    const field = await searchOnPhone(await showTerminal(page, installation), "pelican");
    const previous = field.locator("..").getByRole("button", { name: "Previous match" });

    // 1画面に収まる一致の数より多くさかのぼり、一致が画面の上の端に来るときを必ず通る。
    const hidden: number[] = [];
    for (let step = 0; step < 20; step += 1) {
      await previous.tap();
      hidden.push(await hiddenUnderBar(field));
    }
    expect(hidden).toEqual(hidden.map(() => 0));
  });
});
