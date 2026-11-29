import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const oxlint = resolve("node_modules/.bin/oxlint");
const plugin = resolve("lint/plugin.mjs");

// 本物の Oxlint にこの規則だけを入れて、咎めた待ち時間を返す。
function flaggedDelays(source) {
  const directory = mkdtempSync(join(tmpdir(), "sshc-bare-wait-"));
  try {
    const config = join(directory, ".oxlintrc.json");
    const sample = join(directory, "sample.ts");
    writeFileSync(config, JSON.stringify({ jsPlugins: [plugin], categories: { correctness: "off" }, rules: { "sshc/no-bare-wait": "error" } }));
    writeFileSync(sample, source);
    const run = spawnSync(oxlint, ["-c", config, "-f", "json", sample], { encoding: "utf8" });
    return JSON.parse(run.stdout).diagnostics.map((diagnostic) => diagnostic.message.match(/^待ち時間 (\d+)/)[1]);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

describe("sshc/no-bare-wait", () => {
  it("setTimeout・setInterval・waitForTimeout に数値のまま渡した待ち時間を咎める", () => {
    const delays = flaggedDelays(`
      declare const page: { waitForTimeout(ms: number): Promise<void> };
      setTimeout(() => undefined, 300);
      window.setInterval(() => undefined, 1000);
      await page.waitForTimeout(250);
    `);
    expect(delays).toEqual(["300", "1000", "250"]);
  });

  it("名前の付いた待ち時間と、今の処理のあとを表す 0 は咎めない", () => {
    const delays = flaggedDelays(`
      declare const page: { waitForTimeout(ms: number): Promise<void> };
      const settleMs = 300;
      setTimeout(() => undefined, settleMs);
      setTimeout(() => undefined, 0);
      await page.waitForTimeout(settleMs);
      list.setTimeout?.(5);
    `);
    expect(delays).toEqual([]);
  });
});
