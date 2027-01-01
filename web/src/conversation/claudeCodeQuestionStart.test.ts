import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { isPastQuestionStart } from "./claudeCodeQuestionStart";
import type { ConversationQuestion } from "./conversationBlocks";

// 本物の Claude Code の問いの画面（make qa-claude-code が撮る）である。
const questionScreens = join(dirname(fileURLToPath(import.meta.url)), "../../../internal/terminal/testdata/claude_code_prompts/question");
const screenOf = (name: string) => readFileSync(join(questionScreens, `${name}.txt`), "utf8");

const color: ConversationQuestion = { text: "Which color do you like?", options: ["Red", "Blue"], multiSelect: false };
const sizes: ConversationQuestion = { text: "Which sizes do you need?", options: ["Small", "Large"], multiSelect: true };

describe("isPastQuestionStart", () => {
  it.each(["80x24", "60x24", "40x24", "30x24", "80x9"])("開いたばかりの問い（%s）には、始めから答えられる", (size) => {
    expect(isPastQuestionStart(screenOf(`several-questions-2.1.357-${size}`), [color, sizes])).toBe(false);
  });

  it.each([
    ["次の問いへ進んでいる", "several-questions-choices-2.1.357-80x24", [color, sizes]],
    ["答えを確かめるページまで進んでいる", "several-questions-submit-2.1.357-80x24", [color, sizes]],
    ["1つだけの問いで、もう選んである", "ask-several-choices-2.1.357-80x24", [sizes]],
    ["低い画面の問いで、もう選んである", "ask-several-choices-2.1.357-80x9", [sizes]],
  ])("%sと、始めからは答えられない", (_progress, name, questions) => {
    expect(isPastQuestionStart(screenOf(name), questions)).toBe(true);
  });

  it("何も選ばずに → で次の問いへ進んでいると、始めからは答えられない", () => {
    expect(isPastQuestionStart(screenOf("several-questions-2.1.357-80x24"), [sizes, color])).toBe(true);
  });

  it("❯ が自分で書く欄にあると、番号が文字として入るので、始めからは答えられない", () => {
    const onOwnAnswer = screenOf("several-questions-2.1.357-80x24").replace("❯ 1. Red", "  1. Red").replace("  3. Type", "❯ 3. Type");
    expect(isPastQuestionStart(onOwnAnswer, [color, sizes])).toBe(true);
  });

  it("問いの中の飾りの記号が画面で消えていても、同じ問いと見分ける", () => {
    expect(isPastQuestionStart(screenOf("several-questions-2.1.357-40x24"), [{ ...color, text: "Which `color` do\nyou **like**?" }, sizes])).toBe(false);
  });

  describe("400字で切られた長い問い", () => {
    const rows = Array.from({ length: 12 }, (_, index) => `Row ${index} of the background to read before you answer.`);
    const longQuestion: ConversationQuestion = { ...color, text: `${rows.join(" ").slice(0, 400)}…` };
    const opened = screenOf("several-questions-2.1.357-80x24").replace("  Which color do you like?", rows.map((row) => `  │ ${row}`).join("\n"));

    it("画面に全文が出ていても、開いたばかりなら、始めから答えられる", () => {
      expect(isPastQuestionStart(opened, [longQuestion, sizes])).toBe(false);
    });

    it("何も選ばずに → で次の問いへ進んでいると、始めからは答えられない", () => {
      expect(isPastQuestionStart(screenOf("several-questions-2.1.357-80x24"), [longQuestion, color])).toBe(true);
    });
  });

  it("見出しの無い前のバージョンの問いは読めないので、断らない", () => {
    expect(isPastQuestionStart(screenOf("several-questions-80x24"), [color, sizes])).toBe(false);
  });
});
