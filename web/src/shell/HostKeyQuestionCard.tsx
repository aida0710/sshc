import type { TerminalHostKeyQuestion } from "../api/terminalSessions";
import { useTranslate } from "../i18n/context";
import { Button } from "../ui/surface";
import { NoticeFrame, noticeCardButton, type NoticeFocus } from "../ui/NoticeFrame";
import { hostKeyTypeName } from "./hostKeyTypeName";
import type { HostKeyAnswer } from "./useHostKeyAnswer";

// HostKeyQuestionCard asks whether to trust a host key known_hosts does not have, as the terminal does in words: the
// person compares the fingerprint with the one the host's administrator gave. The terminal shows it over its last
// lines, and an SFTP tab where its file list would be, both while the connection waits on the answer.
export function HostKeyQuestionCard({ question, keyWasRemoved, hostKeyAnswer, focus, onDismiss }: {
  question: TerminalHostKeyQuestion;
  // keyWasRemoved は、このホストの古い鍵をユーザーが今削除したところかである（useHostKeyChangeReview）。尋ねるのは
  // known_hosts に鍵が無いためだが、初めての接続先ではない。
  keyWasRemoved: boolean;
  hostKeyAnswer: HostKeyAnswer;
  focus: NoticeFocus;
  onDismiss?: (() => void) | undefined;
}) {
  const t = useTranslate();
  const { answer, answering } = hostKeyAnswer;
  return (
    <NoticeFrame
      tone="question"
      kicker={t(keyWasRemoved ? "terminal.noticeNewHostKey" : "terminal.noticeFirstConnection")}
      title={t("terminal.noticeCheckHostKey", { target: question.alias || question.hostName })}
      detail={<p className="mt-1.5 break-all font-mono text-xs leading-5 text-ink-muted">{hostKeyTypeName(question.keyType)} {question.fingerprint}</p>}
      focus={focus}
      onDismiss={onDismiss}
    >
      {answer === undefined ? null : (
        <>
          {/* busy-label-exempt: ［やめる］は「〇〇中」の形にならないので、文言を替えず回る印だけを添える（2026-11-25 ユーザーが決めた）。 */}
          <Button busy={answering === false} busyLabel={null} disabled={answering !== null} onClick={() => answer(question.fingerprint, false)} className={noticeCardButton}>{t("terminal.hostKeyReject")}</Button>
          <Button kind="primary" busy={answering === true} busyLabel={t("busy.connecting")} disabled={answering !== null} onClick={() => answer(question.fingerprint, true)} className={noticeCardButton}>{t("terminal.hostKeyAccept")}</Button>
        </>
      )}
    </NoticeFrame>
  );
}
