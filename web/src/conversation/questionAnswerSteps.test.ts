import { describe, expect, it } from "vitest";
import type { ConversationQuestion } from "./conversationBlocks";
import { answersOneAtOnce, isAnswerable, questionAnswerSteps } from "./questionAnswerSteps";

const scope: ConversationQuestion = { text: "どこまで直しますか？", options: ["ローカルだけ", "両方", "全部"], multiSelect: false };
const checks: ConversationQuestion = { text: "どの検査を流しますか？", options: ["単体", "e2e", "lint"], multiSelect: true };

describe("questionAnswerSteps", () => {
  it("1つ選ぶ問いは番号で選んで進み、いくつも選べる問いは選んでから次へ進む", () => {
    expect(questionAnswerSteps([scope, checks], [[1], [2, 0]])).toEqual([
      { kind: "choose", option: 1 },
      { kind: "choose", option: 0 },
      { kind: "choose", option: 2 },
      { kind: "next" },
      { kind: "submit" },
    ]);
  });

  it("最後が1つ選ぶ問いなら、選ぶと確かめる画面へ進むので、そのまま送る", () => {
    expect(questionAnswerSteps([checks, scope], [[0], [2]])).toEqual([
      { kind: "choose", option: 0 },
      { kind: "next" },
      { kind: "choose", option: 2 },
      { kind: "submit" },
    ]);
  });
});

describe("isAnswerable", () => {
  it("どの問いにも答えがあるときだけ送れる", () => {
    expect(isAnswerable([scope, checks], [[1], []])).toBe(false);
    expect(isAnswerable([scope, checks], [[1], [0, 2]])).toBe(true);
  });
});

describe("answersOneAtOnce", () => {
  it("1つの問いから1つ選ぶ形だけが、押すだけで答えになる", () => {
    expect(answersOneAtOnce([scope])).toBe(true);
    expect(answersOneAtOnce([checks])).toBe(false);
    expect(answersOneAtOnce([scope, checks])).toBe(false);
  });
});
