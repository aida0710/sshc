import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const oxlint = resolve("node_modules/.bin/oxlint");
const plugin = resolve("lint/plugin.mjs");

// 本物の Oxlint にこの規則だけを入れ、files（src/ からの相対パスと中身）を検査して、咎めた import 先を返す。
function flaggedSpecifiers(files) {
  const directory = mkdtempSync(join(tmpdir(), "sshc-deep-import-"));
  try {
    const config = join(directory, ".oxlintrc.json");
    writeFileSync(config, JSON.stringify({ jsPlugins: [plugin], categories: { correctness: "off" }, rules: { "sshc/no-deep-import": "error" } }));
    const paths = Object.entries(files).map(([path, source]) => {
      const file = join(directory, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, source);
      return file;
    });
    const run = spawnSync(oxlint, ["-c", config, "-f", "json", ...paths], { encoding: "utf8" });
    return JSON.parse(run.stdout).diagnostics.map((diagnostic) => diagnostic.message.match(/^`([^`]+)`/)[1]).sort();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

describe("sshc/no-deep-import", () => {
  it("ほかの最上位のディレクトリの下の階層を読む import と export と動的 import を咎める", () => {
    const flagged = flaggedSpecifiers({
      "src/shell/Screen.tsx": `
        import { layout } from "../terminal/splitView/layout";
        export { pane } from "../terminal/splitView/pane";
        export const lazy = () => import("../terminal/splitView/View");
      `,
    });
    expect(flagged).toEqual(["../terminal/splitView/View", "../terminal/splitView/layout", "../terminal/splitView/pane"]);
  });

  it("最上位のディレクトリの直下の入口と、同じ最上位のディレクトリの中と、src の外は咎めない", () => {
    const flagged = flaggedSpecifiers({
      "src/shell/Screen.tsx": `import { sessions } from "../terminal/sessions";\nimport { messages } from "../i18n/messages";`,
      "src/terminal/View.tsx": `import { run } from "./commands/run";\nimport { size } from "../../internal/terminal/testdata/size.json";`,
      "src/terminal/commands/run.ts": `import { layout } from "../splitView/layout";`,
      "e2e/split.spec.ts": `import { minimum } from "../src/splitView/geometry";`,
    });
    expect(flagged).toEqual([]);
  });
});
