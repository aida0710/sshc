import { useState } from "react";
import type { KeyBarKey } from "../keybar/keySequences";
import { isClaudeCodeQuestionShown } from "./claudeCodeQuestionScreen";
import { questionAnswerSteps, type AnswerStep, type ConversationQuestion } from "./questionAnswerSteps";
import type { TerminalScreen } from "./terminalScreen";

// answerRedrawLimitMs は、キーを1つ送ってから、Claude Code が問いの画面を描き直すまで待つ上限である。
// 描き直しは数十ミリ秒で来る。問いのある画面が来なければ、画面が思ったものでないので、続きを送らない。
const answerRedrawLimitMs = 3000;

// useQuestionAnswers は、いくつもの問い・いくつも選べる問いの答えを、Claude Code の問いの画面へのキーにして送る。
//
// キーは1つずつ、Claude Code が描き直すのを待ってから次を送る。まとめて送ると、Claude Code は選んだものを
// 取りこぼす（2.1.335 で確認）。
export function useQuestionAnswers({ screen, sendInput, sendKey, onStuck }: {
  screen: Pick<TerminalScreen, "redrawn" | "shownText">;
  sendInput: (text: string) => void;
  sendKey: (key: KeyBarKey) => void;
  // onStuck は、途中で描き直しが来ず、続きを送らなかったときに呼ぶ。残りはターミナルで答えてもらう。
  onStuck: () => void;
}) {
  // sending は、答えのキーを送っている最中かである。そのあいだ、同じ答えを重ねて送らせない。番号のキーは
  // 選ぶ・外すの切り替えなので、2度送ると答えが変わる。
  const [sending, setSending] = useState(false);

  function send(step: AnswerStep) {
    if (step.kind === "choose") sendInput(String(step.option + 1));
    else sendKey({ key: step.kind === "next" ? "ArrowRight" : "Enter" });
  }

  async function answer(questions: readonly ConversationQuestion[], answers: readonly (readonly number[])[]) {
    if (sending) return;
    setSending(true);
    // 問いが閉じたあと（ほかのクライアントやターミナルで答えた、取り消した）に送ったキーは、Claude Code の入力欄への
    // 発言や、次に出た許可の確認への答えになる。キーは、問いが画面にあるあいだだけ送る。
    const questionShown = () => isClaudeCodeQuestionShown(screen.shownText());
    const steps = questionAnswerSteps(questions, answers);
    for (const [index, step] of steps.entries()) {
      if (!questionShown()) {
        onStuck();
        break;
      }
      const redrawn = screen.redrawn(answerRedrawLimitMs, questionShown);
      send(step);
      // 最後のキー（送信）のあとは、次に送るものが無いので待たない。
      if (index < steps.length - 1 && !(await redrawn)) {
        onStuck();
        break;
      }
    }
    setSending(false);
  }

  return { sending, answer };
}
