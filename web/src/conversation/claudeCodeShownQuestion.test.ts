import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { claudeCodeShownQuestion } from "./claudeCodeShownQuestion";

// 本物の Claude Code の問いの画面（make qa-claude-code が撮る）である。
const questionScreens = join(dirname(fileURLToPath(import.meta.url)), "../../../internal/terminal/testdata/claude_code_prompts/question");
const shownOn = (name: string, message: string) => claudeCodeShownQuestion(readFileSync(join(questionScreens, name), "utf8"), message);
const colorReport = "answer: Which color do you like? (Red · Blue)";

const rule = "─".repeat(46);
const screenOf = (...rows: string[]) => [rule, " Ask · 道具", "", ...rows, "", "  enter to select · esc to cancel"].join("\n");

describe("claudeCodeShownQuestion", () => {
  it.each(["80x24", "60x24", "40x24", "30x24"])("1つだけの問いの画面（%s）から、選択肢と説明を読む", (size) => {
    expect(shownOn(`ask-2.1.357-${size}.txt`, colorReport)).toEqual({
      text: "Which color do you like?", options: ["Red", "Blue"], optionDescriptions: ["About red", "About blue"], multiSelect: false,
    });
  });

  it.each(["ask-several-choices-2.1.357-80x24.txt", "ask-several-choices-2.1.357-30x24.txt", "ask-several-choices-on-submit-2.1.357-40x24.txt"])("いくつも選べる問いも、選んだ印を除いて読む（%s）", (name) => {
    expect(shownOn(name, "answer: Which sizes do you need? (Small · Large)")).toEqual({
      text: "Which sizes do you need?", options: ["Small", "Large"], optionDescriptions: ["About small", "About large"], multiSelect: true,
    });
  });

  it("報告の選択肢が画面と違えば読まない", () => {
    expect(shownOn("ask-2.1.357-80x24.txt", "answer: Which color do you like? (Red · Green)")).toBeNull();
    expect(shownOn("ask-2.1.357-80x24.txt", "answer: Which color do you like? (Red · Blue · Green)")).toBeNull();
    expect(shownOn("ask-2.1.357-80x24.txt", "")).toBeNull();
  });

  it.each([
    ["画面に収まらずに省かれた選択肢がある", "ask-2.1.357-80x9.txt", colorReport],
    ["問いがいくつもある", "several-questions-2.1.357-80x24.txt", colorReport],
    ["答えたあと", "../none/after-answering-question-2.1.357-80x24.txt", colorReport],
  ])("%s画面からは読まない", (_name, screen, message) => {
    expect(shownOn(screen, message)).toBeNull();
  });

  it("折り返した選択肢と、括弧の入った問いと選択肢を、報告の文のとおりに読む", () => {
    const screen = screenOf(
      " 使う道具はどれですか？（1つ）", "",
      "  ❯ 1. バージョン管理 (git) とコードレビューの", "       仕組みをまとめて使う", "       変更の履歴を残す。GitHub", "       Actions も使う",
      "    2. エディタ", "       文字を書く", "    3. Type something else",
    );
    expect(claudeCodeShownQuestion(screen, "answer: 使う道具はどれですか？（1つ） (バージョン管理 (git) とコードレビューの仕組みをまとめて使う · エディタ)")).toEqual({
      text: "使う道具はどれですか？（1つ）",
      options: ["バージョン管理 (git) とコードレビューの仕組みをまとめて使う", "エディタ"],
      optionDescriptions: ["変更の履歴を残す。GitHub Actions も使う", "文字を書く"],
      multiSelect: false,
    });
  });
});
