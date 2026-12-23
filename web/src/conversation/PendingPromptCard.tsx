import { useTranslate } from "../i18n/context";
import { Button } from "../ui/surface";
import type { ConversationToolCall } from "./conversationBlocks";
import { PermissionSubject } from "./PermissionSubject";
import { PromptOptionButton } from "./PromptOptionButton";
import { answersOneAtOnce } from "./questionAnswerSteps";
import { QuestionsForm } from "./QuestionsForm";
import type { QuestionAnswersDraft } from "./useQuestionAnswers";

const card = "rounded-inset border border-notice-line bg-notice p-3";
const heading = "text-ui font-semibold text-notice-ink";

// PendingPromptCard は、Claude Code がユーザーの返事を待っているときに、会話の最後に出すカードである。
// 許可の確認と、選択肢から選ぶ問いには、ここで答えられる。ほかの問いは、ターミナルで答える。
export function PendingPromptCard({ kind, call, message, onAllow, onDeny, permissionOptions, choosingPermissionOption, onChoosePermissionOption, onChoose, answersDraft, onChooseAnswers, onSendAnswers, onShowTerminal }: {
  // kind は、Claude Code が報告した、待っているものの種類である。
  kind: "permission" | "question" | "auth" | undefined;
  // call は、返事を待っている道具の呼び出しである。会話の記録から1つに決められなければ null。
  call: ConversationToolCall | null;
  // message は、Claude Code が状態の報告に付けた、何を待っているかの文である（"approve Bash: git push"）。無ければ ""。
  message: string;
  onAllow: () => void;
  onDeny: () => void;
  // permissionOptions は、ターミナルの許可の確認に出ている選択肢の文である（「Yes, and don't ask again for …」など）。
  // 読めなければ null で、［許可］［拒否］を出す。
  permissionOptions: readonly string[] | null;
  choosingPermissionOption: boolean;
  onChoosePermissionOption: (index: number) => void;
  // onChoose は、1つの問いから1つ選ぶ形のとき、index 番目（0 から）の選択肢で答える。
  onChoose: (index: number) => void;
  // answersDraft は、いくつもの問い・いくつも選べる問いに、いま選んである答えである。onChooseAnswers は選び直し、
  // onSendAnswers はまとめて送る。
  answersDraft: QuestionAnswersDraft;
  onChooseAnswers: (chosen: number[][]) => void;
  onSendAnswers: () => void;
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
        <QuestionsForm questions={questions} draft={answersDraft} onChoose={onChooseAnswers} onSend={onSendAnswers} />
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
            <PromptOptionButton key={index} number={index + 1} label={option} onClick={() => onChoose(index)} />
          ))}
        </div>
        {answerInTerminal}
      </div>
    );
  }
  // 何の許可かは、会話の記録の呼び出しの入力か、Claude Code 自身の報告の文で言う。どちらも無ければ、何を許可するのかを
  // 見せられないので、ここでは答えさせない。
  const shownCall = call !== null && (call.summary !== "" || call.detail !== "") ? call : null;
  if (kind === "permission" && (shownCall !== null || message !== "")) {
    return (
      <div className={card}>
        <p className={heading}>{shownCall === null ? t("conversation.permissionWaiting") : t("conversation.permissionQuestion", { tool: shownCall.name })}</p>
        <PermissionSubject call={shownCall} message={message} />
        {permissionOptions === null ? (
          <div className="mt-2.5 flex flex-wrap gap-2">
            <Button kind="primary" onClick={onAllow}>{t("conversation.allow")}</Button>
            <Button onClick={onDeny}>{t("conversation.deny")}</Button>
          </div>
        ) : (
          // 選択肢の文は Claude Code の画面のまま（英語）出す。訳すと、ターミナルの画面と見比べられなくなる。
          <div className="mt-2.5 flex flex-col gap-2">
            {permissionOptions.map((option, index) => (
              <PromptOptionButton key={index} number={index + 1} label={option} disabled={choosingPermissionOption} onClick={() => onChoosePermissionOption(index)} />
            ))}
          </div>
        )}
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
