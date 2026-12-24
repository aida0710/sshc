import type { TerminalSession } from "../api/terminalSessions";
import { useTranslate } from "../i18n/context";
import { HostKeyQuestionCard } from "../shell/HostKeyQuestionCard";
import type { HostKeyAnswer } from "../shell/useHostKeyAnswer";
import { NoticeFrame, noticeCardButton, type NoticeFocus } from "../ui/NoticeFrame";
import { requestBrowserNotificationPermission } from "../ui/browserNotifications";
import { Button } from "../ui/surface";
import type { NotificationPermissionNotice } from "./useNotificationPermissionNotice";
import { PasswordSaveCard } from "./PasswordSaveCard";
import type { TerminalNotice } from "./terminalNotice";

// TerminalNoticeCard は、ユーザーを待っているセッションの状態を、ターミナルの上の帯より大きく、同じ操作を付けて出す。
// 広い画面では帯も同じことを言い続けるので、カードを隠してログを読み、帯から操作できる。読み上げが同じことを2度
// 言わないよう、カードは読み上げの領域にしない。帯に無い問いは useCardAnnouncement が読ませる。スマホは2つを一緒に
// 開き、カードが言うことを帯から外す（rowsSaidByCard）。
export function TerminalNoticeCard({ notice, session, hostKeyWasRemoved, hostKeyAnswer, notificationPermission, focus, onAnswerPasswordSave, onDismiss, onResumeProgram }: {
  notice: TerminalNotice;
  session: TerminalSession;
  hostKeyWasRemoved: boolean;
  hostKeyAnswer: HostKeyAnswer;
  notificationPermission: NotificationPermissionNotice;
  focus: NoticeFocus;
  onAnswerPasswordSave: ((save: boolean) => Promise<boolean>) | undefined;
  onDismiss: () => void;
  // onResumeProgram types the command that starts the previous shell's program again.
  onResumeProgram: (command: string) => void;
}) {
  const frame = { focus, onDismiss };
  switch (notice.kind) {
    case "host-key":
      return session.hostKeyQuestion === undefined ? null : (
        <HostKeyQuestionCard question={session.hostKeyQuestion} keyWasRemoved={hostKeyWasRemoved} hostKeyAnswer={hostKeyAnswer} focus={focus} onDismiss={onDismiss} />
      );
    case "password-save":
      return onAnswerPasswordSave === undefined ? null : <PasswordSaveCard focus={focus} onAnswer={onAnswerPasswordSave} />;
    case "notification-permission":
      return <NotificationPermissionCard notificationPermission={notificationPermission} focus={focus} />;
    case "resume-program":
      return session.resume === undefined ? null : <ResumeCard resume={session.resume} onResumeProgram={onResumeProgram} frame={frame} />;
  }
}

// FrameBehaviour は、カードの枠（NoticeFrame）に渡す、フォーカスの扱い（terminalCardFocus）と隠す操作である。
type FrameBehaviour = { focus: NoticeFocus; onDismiss: () => void };

function ResumeCard({ resume, onResumeProgram, frame }: {
  resume: NonNullable<TerminalSession["resume"]>;
  onResumeProgram: (command: string) => void;
  frame: FrameBehaviour;
}) {
  const t = useTranslate();
  return (
    <NoticeFrame
      tone="notice"
      title={t("terminal.resumeTitle", { program: resume.program })}
      detail={<code className="mt-1 block break-all font-mono text-xs text-ink-muted">{resume.command}</code>}
      {...frame}
    >
      <Button kind="primary" onClick={() => onResumeProgram(resume.command)} className={noticeCardButton}>{t("terminal.resumeRun")}</Button>
    </NoticeFrame>
  );
}

// Hiding this card ends it for good: it is asked once, not each time a phone hides its notices.
function NotificationPermissionCard({ notificationPermission, focus }: {
  notificationPermission: NotificationPermissionNotice;
  focus: NoticeFocus;
}) {
  const t = useTranslate();
  function enable() {
    notificationPermission.finish();
    // The answer is the person's in Android's or the browser's own dialog; Settings > Notifications shows it from then on.
    requestBrowserNotificationPermission().catch(() => undefined);
  }
  return (
    <NoticeFrame
      tone="question"
      title={t("terminal.noticeNotificationPermission")}
      body={t("terminal.noticeNotificationPermissionBody")}
      focus={focus}
      onDismiss={notificationPermission.finish}
    >
      <Button kind="primary" onClick={enable} className={noticeCardButton}>{t("terminal.browserNotificationsEnable")}</Button>
    </NoticeFrame>
  );
}
