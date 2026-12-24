import { useTranslate } from "../i18n/context";
import { hintText } from "../ui/form";
import { Button } from "../ui/surface";
import type { ConversationQuestion } from "./conversationBlocks";
import { OptionText } from "./OptionText";
import { PromptHeadingMark } from "./PromptHeading";
import { isAnswerable } from "./questionAnswerSteps";
import type { QuestionAnswersDraft } from "./useQuestionAnswers";

// QuestionsForm は、いくつもの問い・いくつも選べる問いに、チャットで答える欄である。全部の問いに答えを選んで
// から、まとめて送る。Claude Code の問いの画面には、送るときに1度だけキーを送る。
export function QuestionsForm({ questions, draft, onChoose, onSend }: {
  questions: readonly ConversationQuestion[];
  // draft は、いま選んである答えである。
  draft: QuestionAnswersDraft;
  // onChoose は、問いごとの、選んだ選択肢の位置（0 から）を置き換える。
  onChoose: (chosen: number[][]) => void;
  onSend: () => void;
}) {
  const t = useTranslate();
  // 送り終えてから、Claude Code が問いを閉じてカードが消えるまでのあいだも、選び直しと送り直しをさせない。番号の
  // キーは、問いが閉じたあとでは Claude Code の入力欄に入る。
  const locked = draft.state !== "choosing";

  function toggle(questionIndex: number, option: number) {
    onChoose(questions.map((question, index) => {
      const chosen = draft.chosen[index] ?? [];
      if (index !== questionIndex) return [...chosen];
      if (!question.multiSelect) return [option];
      return chosen.includes(option) ? chosen.filter((other) => other !== option) : [...chosen, option];
    }));
  }

  return (
    <div className="flex flex-col gap-4">
      {questions.map((question, questionIndex) => (
        <fieldset key={questionIndex} disabled={locked} className="flex flex-col gap-2">
          {/* legend には fieldset の gap が効かないので、選択肢との間は legend の余白で空ける。 */}
          <legend className="mb-2">
            <span className="block text-ui font-semibold text-ink"><PromptHeadingMark />{question.text}</span>
            {question.multiSelect ? <span className={`block ${hintText}`}>{t("conversation.questionMultiSelect")}</span> : null}
          </legend>
          {question.options.map((option, optionIndex) => {
            const chosen = draft.chosen[questionIndex]?.includes(optionIndex) ?? false;
            return (
              <button key={optionIndex} type="button" role={question.multiSelect ? "checkbox" : "radio"} aria-checked={chosen} onClick={() => toggle(questionIndex, optionIndex)}
                className={`flex min-h-11 items-center gap-2.5 rounded-md border px-3 py-2 text-left text-ui text-ink ${chosen ? "border-accent bg-select-fill" : "border-control-line bg-card hover:bg-hover"}`}>
                <span aria-hidden="true" className={`flex size-5 shrink-0 items-center justify-center text-2xs ${question.multiSelect ? "rounded-sm" : "rounded-full"} ${chosen ? "bg-accent text-accent-ink" : "bg-well text-ink-muted"}`}>{chosen ? "✓" : optionIndex + 1}</span>
                <OptionText label={option} description={question.optionDescriptions?.[optionIndex]} />
              </button>
            );
          })}
        </fieldset>
      ))}
      <div>
        <Button kind="primary" busy={draft.state === "sending"} busyLabel={t("busy.sending")} disabled={draft.state === "sent" || !isAnswerable(questions, draft.chosen)} onClick={onSend}>
          {t("conversation.sendAnswers")}
        </Button>
      </div>
    </div>
  );
}
