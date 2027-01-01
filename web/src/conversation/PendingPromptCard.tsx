import { useTranslate, type Translate } from "../i18n/context";
import { PanelState } from "../ui/PanelState";
import { Button } from "../ui/surface";
import type { ConversationToolCall } from "./conversationBlocks";
import { PermissionSubject } from "./PermissionSubject";
import { PromptHeading } from "./PromptHeading";
import { PromptOptionButton } from "./PromptOptionButton";
import { answersOneAtOnce } from "./questionAnswerSteps";
import { QuestionsForm } from "./QuestionsForm";
import type { PermissionOptions } from "./usePermissionChoices";
import type { QuestionAnswersDraft } from "./useQuestionAnswers";
import type { PermissionScreenSubject } from "./claudeCodePermissionScreen";
import { QuestionPageForm } from "./QuestionPageForm";
import type { QuestionPageControl } from "./useQuestionPage";

// questionReportPrefix は、Claude Code が問いの答えを待つときに、状態の報告の文の前に付ける言葉である。
const questionReportPrefix = /^answer: /u;

// カードは、ほかのカードと同じ地にして、縁と見出しの点だけを注意の色にする。面を注意の色で塗ると、中のコマンドと
// ボタンより先に、地の色が目に入る。
const card = "rounded-inset border border-notice-ink/40 bg-card p-3";

// permissionHeading は、許可の確認の見出しである。call は、許可を求めている呼び出しで、分からなければ null。
function permissionHeading(t: Translate, call: ConversationToolCall | null): string {
  if (call === null) return t("conversation.permissionWaiting");
  return call.plan === undefined ? t("conversation.permissionQuestion", { tool: call.name }) : t("conversation.planQuestion");
}

// PermissionAnswers は、許可の確認に答えるボタンである。ターミナルの画面の選択肢を読めないと分かったときだけ、［許可］
// ［拒否］を出す。読み終えるまでは、答えるボタンを出さない。先に［許可］を出すと、押そうとした所が、あとから出た
// 選択肢の別の答え（No）に替わる。
function PermissionAnswers({ options, choosing, onChoose, onAllow, onDeny }: {
  options: PermissionOptions;
  choosing: boolean;
  onChoose: (index: number) => void;
  onAllow: () => void;
  onDeny: () => void;
}) {
  const t = useTranslate();
  if (options === "reading") return <PanelState layout="line" tone="loading" title={t("conversation.permissionOptionsLoading")} />;
  if (options === "unreadable") {
    return (
      <div className="flex flex-wrap gap-2">
        <Button kind="primary" onClick={onAllow}>{t("conversation.allow")}</Button>
        <Button onClick={onDeny}>{t("conversation.deny")}</Button>
      </div>
    );
  }
  // 選択肢の文は Claude Code の画面のまま（英語）出す。訳すと、ターミナルの画面と見比べられなくなる。
  return (
    <div className="flex flex-col gap-2">
      {options.map((option, index) => (
        <PromptOptionButton key={index} number={index + 1} label={option} disabled={choosing} onClick={() => onChoose(index)} />
      ))}
    </div>
  );
}

// PendingPromptCard は、Claude Code がユーザーの返事を待っているときに、会話の最後に出すカードである。
// 許可の確認と、選択肢から選ぶ問いには、ここで答えられる。ほかの問いは、ターミナルで答える。認証が必要なときは、
// そのことだけを言う。入力欄はそのまま使える。
export function PendingPromptCard({ kind, call, message, onAllow, onDeny, permissionOptions, permissionScreenSubject, questionPage, choosingPermissionOption, onChoosePermissionOption, onChoose, answersDraft, onChooseAnswers, onSendAnswers, onShowTerminal }: {
  // kind は、Claude Code が報告した、待っているものの種類である。
  kind: "permission" | "question" | "auth" | undefined;
  // call は、返事を待っている道具の呼び出しである。会話の記録から1つに決められなければ null。
  call: ConversationToolCall | null;
  // message は、Claude Code が状態の報告に付けた、何を待っているかの文である（"approve Bash: git push"）。無ければ ""。
  message: string;
  onAllow: () => void;
  onDeny: () => void;
  // permissionOptions は、ターミナルの許可の確認に出ている選択肢の文である（「Yes, and don't ask again for …」など）。
  permissionOptions: PermissionOptions;
  // permissionScreenSubject は、call が無いときに出す、ターミナルの確認の中身である。
  permissionScreenSubject: PermissionScreenSubject | null;
  // questionPage は、call が無いときに使う、ターミナルに出ている問いのページである。
  questionPage: QuestionPageControl;
  choosingPermissionOption: boolean;
  onChoosePermissionOption: (index: number) => void;
  // onChoose は、1つの問いから1つ選ぶ形のとき、index 番目（0 から）の選択肢 label で答える。
  onChoose: (index: number, label: string) => void;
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
  if (kind === "auth") {
    return (
      <div className={card}>
        <PromptHeading>{t("conversation.authRequired")}</PromptHeading>
        {message === "" ? null : <p className="mt-1 text-ui break-words text-ink">{message}</p>}
      </div>
    );
  }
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
        <PromptHeading>{question.text}</PromptHeading>
        <div className="mt-2.5 flex flex-col gap-2">
          {question.options.map((option, index) => (
            <PromptOptionButton key={index} number={index + 1} label={option} description={question.optionDescriptions?.[index]} onClick={() => onChoose(index, option)} />
          ))}
        </div>
        {answerInTerminal}
      </div>
    );
  }
  // 何の許可かは、会話の記録の呼び出しの入力か、Claude Code 自身の報告の文で言う。どちらも無ければ、何を許可するのかを
  // 見せられないので、ここでは答えさせない。
  const shownCall = call !== null && (call.summary !== "" || call.detail !== "" || call.plan !== undefined) ? call : null;
  if (kind === "permission" && (shownCall !== null || message !== "" || permissionScreenSubject !== null)) {
    return (
      <div className={card}>
        <PromptHeading>{permissionHeading(t, shownCall)}</PromptHeading>
        <PermissionSubject call={shownCall} message={message} screenSubject={permissionScreenSubject} />
        <div className="mt-2.5">
          <PermissionAnswers options={permissionOptions} choosing={choosingPermissionOption} onChoose={onChoosePermissionOption} onAllow={onAllow} onDeny={onDeny} />
        </div>
        {answerInTerminal}
      </div>
    );
  }
  if (kind === "question" && call === null && questionPage.page !== null) {
    return (
      <div className={card}>
        {/* ページが替わったら、ボタンを作り直す。前のページで押したボタンのフォーカスが残ると、続けて押した Enter が次の問いへの
            答えになる。 */}
        <QuestionPageForm key={questionPage.page.kind === "question" ? questionPage.page.text : questionPage.page.kind} page={questionPage.page} control={questionPage} />
        {answerInTerminal}
      </div>
    );
  }
  // 会話の記録に無く、画面からも読めない問いは、選択肢を出せない。何を聞かれているかは、報告の文（"answer: どれにしますか？ (赤 · 青)"）で言う。
  const asked = kind === "question" ? message.replace(questionReportPrefix, "") : "";
  return (
    <div className={card}>
      <PromptHeading>{t("conversation.waitingForAnswer")}</PromptHeading>
      {asked === "" ? null : <p className="mt-1 text-ui break-words text-ink">{asked}</p>}
      {answerInTerminal}
    </div>
  );
}
