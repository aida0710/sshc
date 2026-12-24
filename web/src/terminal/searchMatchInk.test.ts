import { SearchAddon } from "@xterm/addon-search";
import { Terminal } from "@xterm/xterm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { contrastRatio } from "../theme/accentColor";
import { searchWithReadableInk } from "./searchMatchInk";

type Rgb = { css: string } | undefined;
type CellDecorations = {
  forEachDecorationAtCell(column: number, line: number, layer: undefined, found: (decoration: { backgroundColorRGB: Rgb; foregroundColorRGB: Rgb }) => void): void;
};

// drawnColours は、マスの装飾の、地と字の色である。DOM と WebGL のどちらの描き方も、マスの色をここから読む。
function drawnColours(view: Terminal, column: number, line: number): { ground: string; ink: string }[] {
  const drawn = (view as unknown as { _core: { _decorationService: CellDecorations } })._core._decorationService;
  const colours: { ground: string; ink: string }[] = [];
  drawn.forEachDecorationAtCell(column, line, undefined, (decoration) => {
    colours.push({ ground: decoration.backgroundColorRGB?.css ?? "", ink: decoration.foregroundColorRGB?.css ?? "" });
  });
  return colours;
}

// 本文に必要な字と地の差（WCAG の 4.5:1）。
const readableContrast = 4.5;

describe("検索で一致した字の色", () => {
  beforeEach(() => {
    vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }));
  });

  // 今の一致とほかの一致の地。ダークとライトの配色の黄色である。
  it.each([
    { theme: "ダーク", match: "#f0b429", active: "#ffd25f" },
    { theme: "ライト", match: "#8a6300", active: "#b07d05" },
  ])("$theme の配色で、今の一致もほかの一致も、地の上で読める色になる", async ({ match, active }) => {
    const view = new Terminal({ cols: 40, rows: 4, allowProposedApi: true });
    view.open(document.body.appendChild(document.createElement("div")));
    const search = new SearchAddon();
    view.loadAddon(searchWithReadableInk(search));
    await new Promise<void>((resolve) => view.write("pelican ready\r\npelican ready", resolve));

    search.findNext("pelican", { decorations: {
      matchBackground: match, matchOverviewRuler: active, activeMatchBackground: active, activeMatchColorOverviewRuler: match,
    } });

    const colours = [...drawnColours(view, 0, 0), ...drawnColours(view, 0, 1)];
    expect(new Set(colours.map(({ ground }) => ground))).toEqual(new Set([match, active]));
    for (const { ground, ink } of colours) expect(contrastRatio(ground, ink)).toBeGreaterThanOrEqual(readableContrast);
    view.dispose();
  });
});
