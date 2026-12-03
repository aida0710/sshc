import type { ConversationToolCall } from "./conversationBlocks";

export type ConversationQuestion = NonNullable<ConversationToolCall["questions"]>[number];

// AnswerStep は、Claude Code の問いの画面に送るキー1つである。
// - choose: 選択肢の番号のキー。1つ選ぶ問いでは、選んで次の問いへ進む。いくつも選べる問いでは、その選択肢を
//   選ぶ・外すを切り替える。
// - next: 次の問い（最後の問いのあとは、答えを確かめる画面）へ進む。
// - submit: 答えを確かめる画面で、答えを送る。
export type AnswerStep = { kind: "choose"; option: number } | { kind: "next" } | { kind: "submit" };

// isAnswerable は、問いのどれにも答えが選んであるかを返す。answers は、問いごとの、選んだ選択肢の位置である。
export function isAnswerable(questions: readonly ConversationQuestion[], answers: readonly (readonly number[])[]): boolean {
  return questions.every((question, index) => {
    const chosen = answers[index] ?? [];
    return question.multiSelect ? chosen.length > 0 : chosen.length === 1;
  });
}

// questionAnswerSteps は、問いの画面が開いたばかり（最初の問いを出していて、何も選んでいない）のときに、
// answers のとおりに答えて送るキーの並びを返す。Claude Code 2.1.335 の画面で確かめた。
export function questionAnswerSteps(questions: readonly ConversationQuestion[], answers: readonly (readonly number[])[]): AnswerStep[] {
  const steps: AnswerStep[] = [];
  questions.forEach((question, index) => {
    const chosen = [...(answers[index] ?? [])].sort((left, right) => left - right);
    for (const option of chosen) steps.push({ kind: "choose", option });
    // いくつも選べる問いは、番号のキーでは進まない。
    if (question.multiSelect) steps.push({ kind: "next" });
  });
  steps.push({ kind: "submit" });
  return steps;
}

// answersOneAtOnce は、問いが「1つの問いから1つ選ぶ」形かを返す。この形では、選択肢を押すだけで答えが決まり、
// 入力欄から書いた文も答えになる。
export function answersOneAtOnce(questions: readonly ConversationQuestion[]): boolean {
  return questions.length === 1 && questions[0]?.multiSelect === false;
}
