import { useTranslate } from "../i18n/context";
import { primaryAction, secondaryAction } from "../ui/form";
import type { ConversationToolCall } from "./conversationBlocks";
import { answersOneAtOnce } from "./questionAnswerSteps";
import { QuestionsForm } from "./QuestionsForm";

const card = "rounded-inset border border-notice-line bg-notice p-3";
const heading = "text-ui font-semibold text-notice-ink";

// PendingPromptCard は、Claude Code がユーザーの返事を待っているときに、会話の最後に出すカードである。
// 許可の確認と、選択肢から選ぶ問いには、ここで答えられる。ほかの問いは、ターミナルで答える。
export function PendingPromptCard({ kind, call, message, answering, onAllow, onDeny, onChoose, onAnswer, onShowTerminal }: {
  // kind は、Claude Code が報告した、待っているものの種類である。
  kind: "permission" | "question" | "auth" | undefined;
  // call は、返事を待っている道具の呼び出しである。会話の記録から1つに決められなければ null。
  call: ConversationToolCall | null;
  // message は、Claude Code が状態の報告に付けた、何を待っているかの文である（"approve Bash: git push"）。無ければ ""。
  message: string;
  onAllow: () => void;
  onDeny: () => void;
  // answering は、問いの答えを Claude Code に送っている最中かである。
  answering: boolean;
  // onChoose は、1つの問いから1つ選ぶ形のとき、index 番目（0 から）の選択肢で答える。
  onChoose: (index: number) => void;
  // onAnswer は、いくつもの問い・いくつも選べる問いに、問いごとの選んだ選択肢の位置で答える。
  onAnswer: (answers: number[][]) => void;
  onShowTerminal: () => void;
}) {
  const t = useTranslate();
  const answerInTerminal = (
    <button type="button" className="mt-2 text-xs text-ink-muted underline mobile-layout:min-h-11" onClick={onShowTerminal}>
      {t("conversation.answerInTerminal")}
    </button>
  );
  const questions = call?.questions;
  if (kind === "question" && questions !== undefined && !answersOneAtOnce(questions)) {
    return (
      <div className={card}>
        <QuestionsForm questions={questions} sending={answering} onSend={onAnswer} />
        {answerInTerminal}
      </div>
    );
  }
  const question = questions?.[0];
  if (kind === "question" && question !== undefined) {
    return (
      <div className={card}>
        <p className={heading}>{question.text}</p>
        <div className="mt-2.5 flex flex-col gap-2">
          {question.options.map((option, index) => (
            <button key={index} type="button" onClick={() => onChoose(index)}
              className="flex min-h-11 items-center gap-2.5 rounded-md border border-control-line bg-card px-3 py-2 text-left text-ui text-ink hover:bg-hover">
              <span aria-hidden="true" className="flex size-5 shrink-0 items-center justify-center rounded-sm bg-well text-2xs text-ink-muted">{index + 1}</span>
              {option}
            </button>
          ))}
        </div>
        {answerInTerminal}
      </div>
    );
  }
  // 何の許可かは、会話の記録の呼び出しか、Claude Code 自身の報告の文で言う。どちらも無ければ、何を許可するのかを
  // 見せられないので、ここでは答えさせない。
  const asked = call === null ? message : call.detail === "" || call.detailKind === "diff" ? call.summary : call.detail;
  if (kind === "permission" && (call !== null || message !== "")) {
    return (
      <div className={card}>
        <p className={heading}>{call === null ? t("conversation.permissionWaiting") : t("conversation.permissionQuestion", { tool: call.name })}</p>
        {asked === "" ? null : (
          <pre className="mt-2 max-h-32 overflow-auto whitespace-pre-wrap break-all rounded-md bg-code-bg p-2 font-mono text-xs leading-[18px] text-code-fg">{asked}</pre>
        )}
        <div className="mt-2.5 flex flex-wrap gap-2">
          <button type="button" className={primaryAction} onClick={onAllow}>{t("conversation.allow")}</button>
          <button type="button" className={secondaryAction} onClick={onDeny}>{t("conversation.deny")}</button>
        </div>
        {answerInTerminal}
      </div>
    );
  }
  return (
    <div className={card}>
      <p className={heading}>{t("conversation.waitingForAnswer")}</p>
      {answerInTerminal}
    </div>
  );
}
