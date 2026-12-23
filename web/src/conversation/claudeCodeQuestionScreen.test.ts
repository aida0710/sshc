import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { isClaudeCodeQuestionShown } from "./claudeCodeQuestionScreen";

// 画面は、sshc エンジンが Claude Code の問いを読む検査と同じもの（internal/terminal/claude_code_prompt_test.go の
// claudeCodePromptScreens）を使う。
const promptScreens = join(dirname(fileURLToPath(import.meta.url)), "../../../internal/terminal/testdata/claude_code_prompts");

function screensIn(folder: string, names: RegExp = /./u): [string, string][] {
  return readdirSync(join(promptScreens, folder))
    .filter((name) => names.test(name))
    .map((name) => [name, readFileSync(join(promptScreens, folder, name), "utf8")]);
}

describe("isClaudeCodeQuestionShown", () => {
  it.each(screensIn("question"))("問いの画面（%s）では、問いが出ている", (_name, text) => {
    expect(isClaudeCodeQuestionShown(text)).toBe(true);
  });

  it.each(screensIn("question", /-80x24/u))("問いの画面（%s）を、UTF-8 でないロケールの tmux が描いても、問いが出ている", (_name, text) => {
    expect(isClaudeCodeQuestionShown(text.replaceAll(/[❯·]/gu, "_"))).toBe(true);
  });

  it.each(screensIn("permission"))("許可の確認の画面（%s）では、問いは出ていない", (_name, text) => {
    expect(isClaudeCodeQuestionShown(text)).toBe(false);
  });

  it.each(screensIn("none", /after-answering|menu-|numbered-text/u))("問いを閉じたあとや Claude Code 自身のメニュー（%s）では、問いは出ていない", (_name, text) => {
    expect(isClaudeCodeQuestionShown(text)).toBe(false);
  });

  it("画面が読めていなければ、問いは出ていない", () => {
    expect(screensIn("question").length).toBeGreaterThan(0);
    expect(isClaudeCodeQuestionShown("")).toBe(false);
  });
});
