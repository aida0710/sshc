import { describe, expect, it } from "vitest";
import { alignedRuns, screenCharacters } from "./cellAlignedRows";

const cell = (chars: string, width = 1) => ({ getChars: () => chars, getWidth: () => width });
const lineOf = (cells: ReturnType<typeof cell>[]) => ({ getCell: (x: number) => cells[x] });

describe("screenCharacters", () => {
  it("reads a character drawn over two cells once, and leaves out the blank cells at the end of the row", () => {
    const line = lineOf([cell("a"), cell("項", 2), cell("", 0), cell("b"), cell(""), cell(" ")]);
    expect(screenCharacters(line, 6)).toEqual([
      { chars: "a", cells: 1 },
      { chars: "項", cells: 2 },
      { chars: "b", cells: 1 },
    ]);
  });

  it("keeps a blank cell inside the row as a space", () => {
    expect(screenCharacters(lineOf([cell("a"), cell(""), cell("b")]), 3).map(({ chars }) => chars).join("")).toBe("a b");
  });

  it("stops at the last column of the screen", () => {
    expect(screenCharacters(lineOf([cell("0"), cell("1"), cell("2"), cell("3")]), 2)).toHaveLength(2);
  });

  it("reads a row the buffer does not have as empty", () => {
    expect(screenCharacters(undefined, 40)).toEqual([]);
  });
});

describe("alignedRuns", () => {
  // WebGL のマス（7.6px）は、ASCII の字体の幅（7.8px）より細い。日本語の字と罫線は 13px で描かれる。
  const advance = (chars: string) => (chars === "項" || chars === "目" || chars === "─" ? 13 : 7.8);

  it("gives each character the width of the cells the screen draws it in", () => {
    const runs = alignedRuns(
      [{ chars: "a", cells: 1 }, { chars: "b", cells: 1 }, { chars: "項", cells: 2 }, { chars: "目", cells: 2 }, { chars: "─", cells: 1 }],
      { cellWidth: 7.6, advance },
    );
    expect(runs).toEqual([
      { text: "ab", letterSpacing: -0.2 },
      { text: "項目", letterSpacing: 2.2 },
      { text: "─", letterSpacing: -5.4 },
    ]);
  });

  it("leaves a character whose width cannot be measured at the layer's spacing", () => {
    expect(alignedRuns([{ chars: "a", cells: 1 }, { chars: "b", cells: 1 }], { cellWidth: 7.6, advance: () => undefined })).toEqual([
      { text: "ab", letterSpacing: null },
    ]);
  });
});
