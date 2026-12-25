import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { claudeCodeQuestionPage } from "./claudeCodeQuestionPage";

// 本物の Claude Code の問いの画面（make qa-claude-code が撮る）である。名前の「80x24」が、画面の桁数と行数である。
const questionScreens = join(dirname(fileURLToPath(import.meta.url)), "../../../internal/terminal/testdata/claude_code_prompts/question");
const pageOn = (name: string) => claudeCodeQuestionPage(readFileSync(join(questionScreens, `${name}.txt`), "utf8"), Number(/-(\d+)x\d+$/u.exec(name)![1]));
const sizes = ["80x24", "60x24", "40x24", "30x24"];

describe("claudeCodeQuestionPage", () => {
  it.each(sizes)("いくつもの問いの、いま出ている問いを読む（%s）", (size) => {
    expect(pageOn(`several-questions-2.1.357-${size}`)).toEqual({
      kind: "question", count: 2, answered: false, text: "Which color do you like?", multiSelect: false,
      options: [{ label: "Red", description: "About red", chosen: false }, { label: "Blue", description: "About blue", chosen: false }],
    });
  });

  it.each(sizes)("いくつも選べる問いでは、選んである選択肢も読む（%s）", (size) => {
    expect(pageOn(`several-questions-choices-2.1.357-${size}`)).toEqual({
      kind: "question", count: 2, answered: true, text: "Which sizes do you need?", multiSelect: true,
      options: [{ label: "Small", description: "About small", chosen: true }, { label: "Large", description: "About large", chosen: false }],
    });
  });

  it.each(sizes)("最後のページでは、選んだ答えの一覧を読む（%s）", (size) => {
    expect(pageOn(`several-questions-submit-2.1.357-${size}`)).toEqual({ kind: "review", count: 2, answered: true, answers: ["Color:  Red", "Sizes:  Small"] });
  });

  it("最後のページの、折り返した長い答えを1つにつなぐ", () => {
    const screen = [
      "─".repeat(46), "  Ask  検査 ✔   道具 ✔   Submit", "", "  検査:  単体テストとe2eの両方を、手元のマシ", "         ンで続けて流す", "  道具:  npm, git", "",
      "  ❯ 1. Submit answers", "    2. Cancel", "", "  esc to cancel",
    ].join("\n");
    expect(claudeCodeQuestionPage(screen, 46)).toMatchObject({ kind: "review", answers: ["検査:  単体テストとe2eの両方を、手元のマシンで続けて流す", "道具:  npm, git"] });
  });

  it.each(["several-questions-2.1.357-80x9", "ask-2.1.357-80x24", "ask-several-choices-2.1.357-80x24"])("選択肢が省かれた画面と、問いが1つの画面からは読まない（%s）", (name) => {
    expect(pageOn(name)).toBeNull();
  });

  it("折り返した長い問いと選択肢を1つにつなぎ、説明と分ける", () => {
    const screen = [
      "─".repeat(46), "  Ask  検査   Color ✔   Submit", "",
      "  │ リリースの前に、どの検査をどのマシンで流", "  │ しますか？", "",
      "    1. 単体テストとe2eの両方を、手元のマシン", "       で続けて流す", "       時間はかかりますが、CIを待たずに分か", "       ります。",
      "  ❯ 2. CIだけ ✔", "       push のあとで待ちます", "    3. Type something else", "", "  enter to select · esc to cancel",
    ].join("\n");
    expect(claudeCodeQuestionPage(screen, 46)).toEqual({
      kind: "question", count: 2, answered: true, text: "リリースの前に、どの検査をどのマシンで流しますか？", multiSelect: false,
      options: [
        { label: "単体テストとe2eの両方を、手元のマシンで続けて流す", description: "時間はかかりますが、CIを待たずに分かります。", chosen: false },
        { label: "CIだけ", description: "push のあとで待ちます", chosen: true },
      ],
    });
  });
});
