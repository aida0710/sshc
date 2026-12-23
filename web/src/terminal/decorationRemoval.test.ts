import { SearchAddon } from "@xterm/addon-search";
import { Terminal } from "@xterm/xterm";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { removeDecorationsReliably } from "./decorationRemoval";

const rows = 12;
const cols = 40;
const decorations = {
  matchBackground: "#f0b429", matchBorder: "#ffd25f", matchOverviewRuler: "#ffd25f",
  activeMatchBackground: "#ffd25f", activeMatchBorder: "#f0b429", activeMatchColorOverviewRuler: "#f0b429",
};

type CellDecorations = {
  forEachDecorationAtCell(column: number, line: number, layer: undefined, found: () => void): void;
};

// colouredLines は、装飾の色が付いているマスのある行である。DOM と WebGL のどちらの描き方も、マスの色をここから読む。
function colouredLines(view: Terminal): number[] {
  const drawn = (view as unknown as { _core: { _decorationService: CellDecorations } })._core._decorationService;
  return Array.from({ length: view.buffer.active.length }, (_, line) => line).filter((line) => {
    let coloured = false;
    for (let column = 0; column < view.cols; column += 1) drawn.forEachDecorationAtCell(column, line, undefined, () => { coloured = true; });
    return coloured;
  });
}

function openTerminal(): Terminal {
  const view = new Terminal({ cols, rows, allowProposedApi: true });
  view.open(document.body.appendChild(document.createElement("div")));
  return view;
}

function write(view: Terminal, data: string): Promise<void> {
  return new Promise((resolve) => view.write(data, resolve));
}

// searchUpTo は、どの行にも一致がある画面で検索し、steps 番目の一致まで進む。
async function searchUpTo(view: Terminal, steps: number): Promise<SearchAddon> {
  const search = new SearchAddon();
  view.loadAddon(search);
  await write(view, Array.from({ length: rows }, (_, row) => `\x1b[${row + 1};1Herror ${row}`).join(""));
  for (let step = 0; step < steps; step += 1) search.findNext("error", { decorations });
  return search;
}

// linesLeftAfterClosing は、steps 番目の一致を見ているときに検索を閉じて、色が残った行である。
async function linesLeftAfterClosing(view: Terminal, steps: number): Promise<number[]> {
  const search = await searchUpTo(view, steps);
  closeSearch(search, view);
  return colouredLines(view);
}

const everyStep = Array.from({ length: rows }, (_, step) => step + 1);

function closeSearch(search: SearchAddon, view: Terminal) {
  search.clearDecorations();
  view.clearSelection();
}

beforeEach(() => {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false, media: query, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {},
  }));
});

describe("検索の一致に付けた色", () => {
  test.each(everyStep)("%i番目の一致を見ているときに検索を閉じても、どの行にも残らない", async (steps) => {
    const view = openTerminal();
    removeDecorationsReliably(view);

    expect(await linesLeftAfterClosing(view, steps)).toEqual([]);
    view.dispose();
  });

  test("検索しているあいだにプログラムが画面を消して描き直しても、検索を閉じれば残らない", async () => {
    const view = openTerminal();
    removeDecorationsReliably(view);
    await write(view, "\x1b[?1049h");
    const search = await searchUpTo(view, 1);
    expect(colouredLines(view)).toHaveLength(rows);

    await write(view, "\x1b[2J\x1b[Hdone");
    expect(colouredLines(view)).toEqual([]);

    closeSearch(search, view);
    expect(colouredLines(view)).toEqual([]);
    view.dispose();
  });

  // これが失敗したら、xterm.js が自分で直している。removeDecorationsReliably と、このファイルのテストは消してよい。
  test("xterm.js だけでは、見ている一致の位置によって、検索を閉じても色が残る", async () => {
    const leftByStep = await Promise.all(everyStep.map(async (steps) => {
      const view = openTerminal();
      const left = await linesLeftAfterClosing(view, steps);
      view.dispose();
      return left.length;
    }));

    expect(Math.max(...leftByStep)).toBeGreaterThan(0);
  });
});
