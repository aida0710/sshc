import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { claudeCodeChosenOption } from "./claudeCodeChosenOption";

// 本物の Claude Code の画面（make qa-claude-code が撮る）である。
const promptScreens = join(dirname(fileURLToPath(import.meta.url)), "../../../internal/terminal/testdata/claude_code_prompts");
const screenOf = (name: string) => readFileSync(join(promptScreens, `${name}.txt`), "utf8");

describe("claudeCodeChosenOption", () => {
  it.each([
    ["開いたばかりの問い", "question/ask-2.1.357-30x24", { number: 1, shownLabel: "Red" }],
    ["選択肢の一部が省かれる低い画面", "question/ask-2.1.357-80x9", { number: 1, shownLabel: "Red" }],
    ["自分で書く欄に打ちかけた問い", "question/ask-typing-2.1.357-40x24", { number: 3, shownLabel: "green" }],
    ["前のバージョンの問い", "question/ask-80x24", { number: 1, shownLabel: "案A" }],
    ["前のバージョンの、選択肢の下の行へ移した問い", "question/ask-chat-about-this-80x24", { number: 4, shownLabel: "Chat about this" }],
    ["左右に分けたペインの問い", "question/ask-split-right-100x30", { number: 1, shownLabel: "案A" }],
  ])("%sから、❯ が付いている選択肢を読む", (_screen, name, chosen) => {
    expect(claudeCodeChosenOption(screenOf(name))).toEqual(chosen);
  });

  it("UTF-8 でないロケールの tmux が ❯ を _ と描いた画面からも読む", () => {
    expect(claudeCodeChosenOption(screenOf("question/ask-typing-2.1.357-80x24").replaceAll(/[❯·]/gu, "_"))).toEqual({ number: 3, shownLabel: "green" });
  });

  it.each([
    ["［Submit］に移してある", "question/ask-several-choices-on-submit-2.1.357-80x24"],
    ["答えて問いが閉じた", "none/after-answering-question-2.1.357-80x24"],
    ["許可の確認が出ている", "permission/bash-2.1.357-80x24"],
  ])("%s画面からは読まない", (_screen, name) => {
    expect(claudeCodeChosenOption(screenOf(name))).toBeNull();
  });
});
