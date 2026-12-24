import { useRef, useState } from "react";
import { useTranslate } from "../i18n/context";
import { NoticeFrame, noticeCardButton, type NoticeFocus } from "../ui/NoticeFrame";
import { Button } from "../ui/surface";

// PasswordSaveCard asks once whether to keep the password typed in the terminal for this connection. Closing the card
// is the same answer as "Don't save": it is asked only once, and a password the engine holds for this question is
// let go of as soon as the question is over.
export function PasswordSaveCard({ focus, onAnswer }: {
  focus: NoticeFocus;
  onAnswer: (save: boolean) => Promise<boolean>;
}) {
  const t = useTranslate();
  const [answering, setAnswering] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);
  const declineButton = useRef<HTMLButtonElement>(null);

  async function answer(save: boolean) {
    if (answering !== null) return;
    setAnswering(save);
    setFailed(false);
    const answered = await onAnswer(save);
    setAnswering(null);
    setFailed(!answered);
  }

  // Escape と × は［保存しない］と同じ答えなので、フォーカスもそのボタンへ移す。［保存する］に残すと、押せなくなった
  // ときにフォーカスが外れ、カードが消えても打つ場所へ戻らない。
  function close() {
    declineButton.current?.focus();
    void answer(false);
  }

  return (
    <NoticeFrame
      tone="question"
      title={t("terminal.noticeSavePassword")}
      body={failed ? <span role="alert">{t("terminal.savePasswordFailed")}</span> : undefined}
      focus={focus}
      onDismiss={close}
    >
      {/* busy-label-exempt: ［保存しない］は「〇〇中」の形にならないので、文言を替えず回る印だけを添える（2026-11-25 ユーザーが決めた）。 */}
      <Button ref={declineButton} busy={answering === false} busyLabel={null} disabled={answering === true} onClick={() => void answer(false)} className={noticeCardButton}>{t("terminal.savePasswordDecline")}</Button>
      <Button kind="primary" busy={answering === true} busyLabel={t("busy.saving")} disabled={answering === false} onClick={() => void answer(true)} className={noticeCardButton}>{t("terminal.savePasswordAccept")}</Button>
    </NoticeFrame>
  );
}
