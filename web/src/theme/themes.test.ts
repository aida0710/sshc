import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "./accentColor";
import { colorThemes } from "./theme";

// Adding a theme takes a line in colorThemes, a file in themes/ and an @import in index.css. These checks
// name the step that was missed, and that the new file paints everything the others do: a colour a theme
// leaves out would show the light theme's.

const themesDirectory = join(__dirname, "themes");

function themeFile(name: string): string {
  return readFileSync(join(themesDirectory, `${name}.css`), "utf8");
}

function declaredColours(css: string): string[] {
  return [...css.matchAll(/^\s*(--ui-[a-z-]+):/gm)].map((match) => match[1]!).sort();
}

function declaredScheme(css: string): string | undefined {
  return /^\s*color-scheme:\s*(light|dark);/m.exec(css)?.[1];
}

function colourOf(css: string, name: string): string {
  return new RegExp(`^\\s*${name}:\\s*(#[0-9a-f]{6});`, "m").exec(css)![1]!;
}

// presetAccents は、設定で選べるさし色のうち、テーマのファイルではなく index.css が決めるものである。
function presetAccents(scheme: string): string[] {
  const index = readFileSync(join(__dirname, "..", "index.css"), "utf8");
  const selector = scheme === "dark" ? String.raw`\[data-scheme="dark"\] \[data-accent="[a-z]+"\]` : String.raw`^\[data-accent="[a-z]+"\]`;
  return [...index.matchAll(new RegExp(`${selector} \\{\\s*--ui-accent: (#[0-9a-f]{6});`, "gm"))].map((match) => match[1]!);
}

// 小さい字を読むのに要る、字と地の明るさの比（WCAG 2 の AA）。コードと差分は 12px の字で出る。
const readableContrast = 4.5;

describe("the themes", () => {
  it("have one file each in themes/, and every file is a theme", () => {
    const files = readdirSync(themesDirectory).filter((file) => file.endsWith(".css")).sort();
    expect(files).toEqual(colorThemes.map((theme) => `${theme.name}.css`).sort());
  });

  it("are all imported by index.css", () => {
    const index = readFileSync(join(__dirname, "..", "index.css"), "utf8");
    for (const theme of colorThemes) expect(index).toContain(`@import "./theme/themes/${theme.name}.css";`);
  });

  it("paint under their own name with their scheme", () => {
    for (const theme of colorThemes) {
      const css = themeFile(theme.name);
      expect(css, theme.name).toContain(`[data-theme="${theme.name}"] {`);
      expect(declaredScheme(css), theme.name).toBe(theme.scheme);
    }
  });

  it("each set every colour the light theme sets", () => {
    const light = declaredColours(themeFile("light"));
    for (const theme of colorThemes) expect(declaredColours(themeFile(theme.name)), theme.name).toEqual(light);
  });

  it("give the top bar a plain #rrggbb, which Android paints its system bars with", () => {
    for (const theme of colorThemes) {
      expect(/^\s*--ui-toolbar:\s*(#[0-9a-f]{6});/m.exec(themeFile(theme.name))?.[1], theme.name).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it("コードの地の上で、コードの字・差分の赤と緑・ファイル名のさし色が、どれも読める濃さになる", () => {
    const unreadable: string[] = [];
    for (const theme of colorThemes) {
      const css = themeFile(theme.name);
      const ground = colourOf(css, "--ui-code-bg");
      const accents = presetAccents(theme.scheme);
      expect(accents.length, theme.name).toBeGreaterThan(0);
      const texts = ["--ui-code-fg", "--ui-danger", "--ui-live", "--ui-accent-lavender"].map((name) => colourOf(css, name));
      for (const text of [...texts, ...accents]) {
        const contrast = contrastRatio(text, ground);
        if (contrast < readableContrast) unreadable.push(`${theme.name}: ${text} on ${ground} is ${contrast.toFixed(2)}`);
      }
    }
    expect(unreadable).toEqual([]);
  });
});
