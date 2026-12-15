import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { defaultStack, fontStack, fonts, knownFont, symbolFontFamily } from "./monospaceFonts";


const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, "..", "index.css"), "utf8");
type Face = { family: string; weight: string; style: string; url: string; unicodeRange: string };
function faces(): Face[] {
  const found: Face[] = [];
  for (const [, body] of css.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
    const text = body ?? "";
    const read = (property: string) =>
      new RegExp(`${property}\\s*:\\s*([^;]+);`).exec(text)?.[1]?.trim() ?? "";
    found.push({
      family: read("font-family").replace(/^"|"$/g, ""),
      weight: read("font-weight"),
      style: read("font-style"),
      url: /url\("([^"]+)"\)/.exec(text)?.[1] ?? "",
      unicodeRange: read("unicode-range"),
    });
  }
  return found;
}

// The fonts a person chooses for the text, unlike the symbols behind every one of them.
function textFaces(): Face[] {
  return faces().filter((face) => face.family !== symbolFontFamily);
}

describe("等幅の字体", () => {
  // A family with no italic design is slanted by the browser from its upright faces.
  const familiesWithoutItalic = new Set(["BIZ UDGothic"]);

  it("ships every weight and slant the terminal actually draws", () => {
    const upright = [["400", "normal"], ["700", "normal"]];
    const italic = [["400", "italic"], ["700", "italic"]];
    for (const family of new Set(textFaces().map((face) => face.family))) {
      const mine = textFaces().filter((face) => face.family === family);
      const wanted = familiesWithoutItalic.has(family) ? upright : [...upright, ...italic];
      const missing = wanted.filter(
        ([weight, style]) => !mine.some((face) => face.weight === weight && face.style === style),
      );
      expect(missing, `${family} に足りない面`).toEqual([]);
    }
  });

  it("has the file behind every face it declares", () => {
    const missing = faces()
      .map((face) => face.url)
      .filter((url) => !existsSync(join(here, "..", "..", "public", url)));
    expect(missing).toEqual([]);
  });

  it("offers every family it bundles, and starts every font it offers with a bundled family", () => {
    const bundled = new Set(textFaces().map((face) => face.family));
    const stacks = fonts.map((font) => font.stack.split(",").map((family) => family.trim().replace(/^"|"$/g, "")));
    for (const family of bundled) expect(stacks.some((stack) => stack.includes(family)), family).toBe(true);
    for (const stack of stacks) expect(bundled.has(stack[0] ?? ""), stack[0]).toBe(true);
  });

  it("always keeps a fallback behind the bundled name", () => {
    for (const font of fonts) expect(font.stack.endsWith("monospace")).toBe(true);
  });

  it("falls back to the Windows monospace fonts before the browser's generic one, after the other systems' fonts", () => {
    const families = defaultStack.split(",").map((family) => family.trim().replace(/^"|"$/g, ""));
    const firstWindowsFont = families.indexOf("Cascadia Mono");
    expect(families.slice(firstWindowsFont)).toEqual(["Cascadia Mono", "Consolas", symbolFontFamily, "monospace"]);
    expect(families.slice(0, firstWindowsFont)).toEqual(
      expect.arrayContaining(["Menlo", "Roboto Mono", "Droid Sans Mono"]),
    );
  });

  it("draws only the symbols with the bundled symbol font, behind the text fonts of every stack", () => {
    const symbols = faces().filter((face) => face.family === symbolFontFamily);
    expect(symbols.map((face) => face.unicodeRange)).toEqual(["U+23F4-23FA"]);
    for (const stack of [defaultStack, ...fonts.map((font) => font.stack)]) {
      expect(stack.endsWith(`"${symbolFontFamily}", monospace`)).toBe(true);
    }
  });

  // 日本語の名前を等幅の既定の並びに任せると、日本語の Windows では MS ゴシックになりうる。
  it("名前の字体は、同梱の字体で描き、無い字は画面の字体で描く", () => {
    const nameFont = /@utility font-name\s*\{[^}]*font-family:\s*([^;]+);/.exec(css)?.[1] ?? "";
    const [first, ...rest] = nameFont.split(/,\s*/);
    expect(textFaces().map((face) => `"${face.family}"`)).toContain(first);
    expect(rest).toEqual(["var(--app-font-family)"]);
  });

  it("同梱していないフォントの名前は、ダウンロードしたフォントとして先に試し、無ければ既定の並びで描く", () => {
    expect(knownFont("jetbrains-mono")?.label).toBe("JetBrains Mono");
    expect(knownFont("fira-code")).toBeNull();
    expect(fontStack("fira-code")).toBe(`"sshc fira-code", ${defaultStack}`);
  });

  it("名前の形をしていない値は、何も選んでいないのと同じに描く", () => {
    expect(fontStack('x", serif; }')).toBe(defaultStack);
    expect(fontStack("")).toBe(defaultStack);
  });
});
