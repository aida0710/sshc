import { useState } from "react";
import type { KeyBarKey } from "../keybar/keySequences";
import { isClaudeCodeQuestionShown } from "./claudeCodeQuestionScreen";
import { isPastQuestionStart } from "./claudeCodeQuestionStart";
import type { ConversationQuestion } from "./conversationBlocks";
import { questionAnswerSteps, type AnswerStep } from "./questionAnswerSteps";
import type { TerminalScreen } from "./terminalScreen";

// answerRedrawLimitMs は、キーを1つ送ってから、Claude Code が問いの画面を描き直すまで待つ上限である。
// 描き直しは数十ミリ秒で来る。問いのある画面が来なければ、画面が思ったものでないので、続きを送らない。
const answerRedrawLimitMs = 3000;

// QuestionAnswersDraft は、チャットで選んだ、1つの呼び出しの問いへの答えである。
export type QuestionAnswersDraft = {
  // chosen は、問いごとの、選んだ選択肢の位置（0 から）である。まだ選んでいない問いは、空か、無い。
  chosen: readonly (readonly number[])[];
  // state は、答えの進み具合である。sent になった答えは、送り直せない。番号のキーは選ぶ・外すの切り替えなので、途中まで
  // 送った答えを始めから送り直すと、違う答えになる。
  state: "choosing" | "sending" | "sent";
};

// QuestionAnswers は、問いの答えを選び、送る口である。callId は、問いを出した呼び出しの、会話の中の id である。
export type QuestionAnswers = {
  draftOf: (callId: string) => QuestionAnswersDraft;
  choose: (callId: string, chosen: readonly (readonly number[])[]) => void;
  send: (callId: string, questions: readonly ConversationQuestion[]) => Promise<void>;
};

const nothingChosen: QuestionAnswersDraft = { chosen: [], state: "choosing" };

// useQuestionAnswers は、いくつもの問い・いくつも選べる問いの答えを持ち、Claude Code の問いの画面へのキーにして送る。
// 答えをここで持つのは、送れずにターミナルに切り替わっても、チャットに戻ると選んだものが残っているようにするため
// である。
//
// キーは1つずつ、Claude Code が描き直すのを待ってから次を送る。まとめて送ると、Claude Code は選んだものを
// 取りこぼす（2.1.335 で確認）。どのキーも、始めから答えるときのものなので、ターミナルで先に手を付けてある問いには、
// 1つも送らない。
export function useQuestionAnswers({ screen, sendInput, sendKey, onStuck }: {
  screen: Pick<TerminalScreen, "redrawn" | "shownText">;
  sendInput: (text: string) => void;
  sendKey: (key: KeyBarKey) => void;
  // onStuck は、答えを最後まで送れなかったときに呼ぶ。残りはターミナルで答えてもらう。
  onStuck: () => void;
}): QuestionAnswers {
  const [draft, setDraft] = useState<QuestionAnswersDraft & { callId: string }>({ callId: "", ...nothingChosen });
  const draftOf = (callId: string) => (draft.callId === callId ? draft : nothingChosen);

  function sendKeyOf(step: AnswerStep) {
    if (step.kind === "choose") sendInput(String(step.option + 1));
    else sendKey({ key: step.kind === "next" ? "ArrowRight" : "Enter" });
  }

  // sendSteps は、キーを順に送り、送った数を返す。
  async function sendSteps(steps: readonly AnswerStep[]): Promise<number> {
    // 問いが閉じたあと（ほかのクライアントやターミナルで答えた、取り消した）に送ったキーは、Claude Code の入力欄への
    // 発言や、次に出た許可の確認への答えになる。キーは、問いが画面にあるあいだだけ送る。
    const questionShown = () => isClaudeCodeQuestionShown(screen.shownText());
    for (const [index, step] of steps.entries()) {
      if (!questionShown()) return index;
      const redrawn = screen.redrawn(answerRedrawLimitMs, questionShown);
      sendKeyOf(step);
      // 最後のキー（送信）のあとは、次に送るものが無いので待たない。
      if (index < steps.length - 1 && !(await redrawn)) return index + 1;
    }
    return steps.length;
  }

  return {
    draftOf,
    choose: (callId, chosen) => setDraft({ callId, chosen, state: "choosing" }),
    async send(callId, questions) {
      const { chosen, state } = draftOf(callId);
      if (state !== "choosing") return;
      setDraft({ callId, chosen, state: "sending" });
      const steps = questionAnswerSteps(questions, chosen);
      const sentSteps = isPastQuestionStart(screen.shownText(), questions) ? 0 : await sendSteps(steps);
      setDraft({ callId, chosen, state: sentSteps === 0 ? "choosing" : "sent" });
      if (sentSteps < steps.length) onStuck();
    },
  };
}
