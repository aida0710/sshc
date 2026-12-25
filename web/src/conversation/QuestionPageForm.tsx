import { useTranslate } from "../i18n/context";
import { hintText } from "../ui/form";
import { Button } from "../ui/surface";
import type { ClaudeCodeQuestionPage } from "./claudeCodeQuestionPage";
import { PromptHeading } from "./PromptHeading";
import { QuestionOptionButton } from "./QuestionOptionButton";
import type { QuestionPageControl } from "./useQuestionPage";

// QuestionPageForm は、会話の記録に無い、いくつもの問いに、ターミナルに出ている順に1つずつ答える欄である。押すたびに
// ターミナルへ送るので、選んだ印もターミナルの画面のとおりに出す。
export function QuestionPageForm({ page, control }: { page: ClaudeCodeQuestionPage; control: QuestionPageControl }) {
  const t = useTranslate();
  const back = page.answered ? <Button disabled={control.waiting} onClick={control.back}>{t("conversation.previousQuestion")}</Button> : null;
  if (page.kind === "review") {
    return (
      <>
        <PromptHeading>{t("conversation.reviewAnswers")}</PromptHeading>
        <ul className="mt-2 flex flex-col gap-1 text-ui text-ink">
          {page.answers.map((answer, index) => <li key={index} className="break-words">{answer}</li>)}
        </ul>
        <div className="mt-3 flex gap-2">
          <Button kind="primary" disabled={control.waiting} onClick={control.submit}>{t("conversation.sendAnswers")}</Button>
          {back}
        </div>
      </>
    );
  }
  return (
    <>
      <PromptHeading>{page.text}</PromptHeading>
      <p className={hintText}>{t("conversation.questionsOneByOne", { count: page.count })}{page.multiSelect ? ` ${t("conversation.questionMultiSelect")}` : ""}</p>
      <div className="mt-2.5 flex flex-col gap-2">
        {page.options.map((option, index) => (
          <QuestionOptionButton key={index} multiSelect={page.multiSelect} chosen={option.chosen} number={index + 1}
            label={option.label} description={option.description} disabled={control.waiting} onClick={() => control.choose(index)} />
        ))}
      </div>
      {page.multiSelect || page.answered ? (
        <div className="mt-3 flex gap-2">
          {page.multiSelect ? <Button kind="primary" disabled={control.waiting || !page.options.some(({ chosen }) => chosen)} onClick={control.next}>{t("conversation.nextQuestion")}</Button> : null}
          {back}
        </div>
      ) : null}
    </>
  );
}
