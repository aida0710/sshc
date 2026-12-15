import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { fontSampleImage, fontSamples } from "./fontSample";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

describe("フォントの見本", () => {
  it("ダウンロードできるどのフォントにも、ダウンロードする前に見せる絵がある", () => {
    const catalogue = readFileSync(join(root, "internal/fontlibrary/catalogue.go"), "utf8");
    const names = [...catalogue.matchAll(/\{Name: "([^"]+)"/g)].map(([, name]) => name ?? "");
    expect(names).toContain("fira-code");
    expect(names.filter((name) => !existsSync(join(root, "web/public", fontSampleImage(name))))).toEqual([]);
  });

  it("絵にした文は、ダウンロードしたあとに描く文と同じ", () => {
    const generator = readFileSync(join(root, "scripts/fonts/generate-font-samples.py"), "utf8");
    expect(generator).toContain(`"UseTerminal": "${fontSamples.terminal}"`);
    expect(generator).toContain(`"UseInterface": "${fontSamples.interface}"`);
  });
});
