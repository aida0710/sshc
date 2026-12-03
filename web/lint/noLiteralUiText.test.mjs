import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const oxlint = resolve("node_modules/.bin/oxlint");
const plugin = resolve("lint/plugin.mjs");

// 本物の Oxlint にこの規則だけを入れて、咎めた文を返す。
function flaggedTexts(source) {
  const directory = mkdtempSync(join(tmpdir(), "sshc-literal-ui-text-"));
  try {
    const config = join(directory, ".oxlintrc.json");
    const sample = join(directory, "sample.tsx");
    writeFileSync(config, JSON.stringify({ jsPlugins: [plugin], categories: { correctness: "off" }, rules: { "sshc/no-literal-ui-text": "error" } }));
    writeFileSync(sample, source);
    const run = spawnSync(oxlint, ["-c", config, "-f", "json", sample], { encoding: "utf8" });
    return JSON.parse(run.stdout).diagnostics.map((diagnostic) => diagnostic.message.match(/^画面に出す文「(.*)」/s)[1]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

describe("sshc/no-literal-ui-text", () => {
  it("JSX に直接書いた英語と日本語の文を咎める", () => {
    const texts = flaggedTexts(`
      export const Row = ({ alias, path }: { alias: string; path: string }) => (
        <p>
          {alias} at {path}
          <span>接続しました</span>
          {"Saved"}
          {alias ? "Ready" : "Waiting"}
        </p>
      );
    `);
    expect(texts).toEqual(["at", "接続しました", "Saved", "Ready", "Waiting"]);
  });

  it("読み上げや入力欄に出る属性の文を咎める", () => {
    const texts = flaggedTexts(`
      export const Field = ({ count }: { count: number }) => (
        <>
          <button aria-label="Close" title={"閉じる"} />
          <input placeholder={\`\${count} hosts\`} />
          <img alt="Logo" />
        </>
      );
    `);
    expect(texts).toEqual(["Close", "閉じる", "hosts", "Logo"]);
  });

  it("翻訳した文、記号と数字だけの文、単位、コードの中の文は咎めない", () => {
    const texts = flaggedTexts(`
      declare function t(key: string): string;
      export const Row = ({ alias, size }: { alias: string; size: number }) => (
        <p aria-label={t("conn.alias")} className="text-ink" data-state="open">
          {alias} · {t("conn.connected")}: 52
          <span>{size} MiB</span>
          <kbd>Esc</kbd>
          <pre><span>ssh r100</span></pre>
        </p>
      );
    `);
    expect(texts).toEqual([]);
  });
});
