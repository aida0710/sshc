import { useState } from "react";
import { useTranslate } from "../i18n/context";
import { hintText } from "../ui/form";
import { Button } from "../ui/surface";
import { isAnswerable, type ConversationQuestion } from "./questionAnswerSteps";

// QuestionsForm は、いくつもの問い・いくつも選べる問いに、チャットで答える欄である。全部の問いに答えを選んで
// から、まとめて送る。Claude Code の問いの画面には、送るときに1度だけキーを送る。
export function QuestionsForm({ questions, sending, onSend }: {
  questions: readonly ConversationQuestion[];
  // sending は、答えを送っている最中かである。
  sending: boolean;
  // onSend は、問いごとの、選んだ選択肢の位置（0 から）で答える。
  onSend: (answers: number[][]) => void;
}) {
  const t = useTranslate();
  const [answers, setAnswers] = useState<number[][]>(() => questions.map(() => []));
  // sent は、この問いの答えをもう送ったかである。キーを送り終えてから、Claude Code が問いを閉じてカードが
  // 消えるまでのあいだに、もう1度送らせない。番号のキーは、問いが閉じたあとでは Claude Code の入力欄に入る。
  const [sent, setSent] = useState(false);
  const locked = sending || sent;

  function toggle(questionIndex: number, option: number) {
    const question = questions[questionIndex];
    if (question === undefined) return;
    setAnswers(answers.map((chosen, index) => {
      if (index !== questionIndex) return chosen;
      if (!question.multiSelect) return [option];
      return chosen.includes(option) ? chosen.filter((other) => other !== option) : [...chosen, option];
    }));
  }

  return (
    <div className="flex flex-col gap-4">
      {questions.map((question, questionIndex) => (
        <fieldset key={questionIndex} disabled={locked} className="flex flex-col gap-2">
          <legend className="text-ui font-semibold text-notice-ink">{question.text}</legend>
          {question.multiSelect ? <p className={hintText}>{t("conversation.questionMultiSelect")}</p> : null}
          {question.options.map((option, optionIndex) => {
            const chosen = answers[questionIndex]?.includes(optionIndex) ?? false;
            return (
              <button key={optionIndex} type="button" role={question.multiSelect ? "checkbox" : "radio"} aria-checked={chosen} onClick={() => toggle(questionIndex, optionIndex)}
                className={`flex min-h-11 items-center gap-2.5 rounded-md border px-3 py-2 text-left text-ui text-ink ${chosen ? "border-accent bg-select-fill" : "border-control-line bg-card hover:bg-hover"}`}>
                <span aria-hidden="true" className={`flex size-5 shrink-0 items-center justify-center text-2xs ${question.multiSelect ? "rounded-sm" : "rounded-full"} ${chosen ? "bg-accent text-accent-ink" : "bg-well text-ink-muted"}`}>{chosen ? "✓" : optionIndex + 1}</span>
                {option}
              </button>
            );
          })}
        </fieldset>
      ))}
      <div>
        <Button kind="primary" busy={sending} busyLabel={t("busy.sending")} disabled={sent || !isAnswerable(questions, answers)}
          onClick={() => {
            setSent(true);
            onSend(answers);
          }}>
          {t("conversation.sendAnswers")}
        </Button>
      </div>
    </div>
  );
}
