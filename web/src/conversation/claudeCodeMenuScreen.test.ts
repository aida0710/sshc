import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { isClaudeCodeMenuShown } from "./claudeCodeMenuScreen";
import type { ScreenCell } from "./terminalScreen";

const promptScreens = join(dirname(fileURLToPath(import.meta.url)), "../../../internal/terminal/testdata/claude_code_prompts");

function screensIn(folder: string, names: (name: string) => boolean): [string, ScreenCell[][]][] {
  const found = readdirSync(join(promptScreens, folder)).filter(names);
  return found.map((name) => [name, readFileSync(join(promptScreens, folder, name), "utf8").split("\n")
    .map((row) => [...row].map((text) => ({ text, dim: false, inverse: false })))]);
}

const isMenu = (name: string) => name.startsWith("menu-");

describe("isClaudeCodeMenuShown", () => {
  // 前のバージョンの /theme は、線が画面の上に隠れた画面を写してある。
  it.each(screensIn("none", (name) => isMenu(name) && name !== "menu-theme-80x24.txt"))("コマンドで開いたメニューの画面（%s）では、メニューが出ている", (_name, rows) => {
    expect(isClaudeCodeMenuShown(rows)).toBe(true);
  });

  it.each([
    ...screensIn("none", (name) => !isMenu(name)),
    ...screensIn("permission", () => true),
    ...screensIn("question", () => true),
  ])("入力欄・許可の確認・問いの画面（%s）では、メニューは出ていない", (_name, rows) => {
    expect(isClaudeCodeMenuShown(rows)).toBe(false);
  });
});
