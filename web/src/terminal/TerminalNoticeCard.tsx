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

// TerminalNoticeCard shows a state of the session that waits on the person, larger than the strip above the
// terminal and with the same actions. A wider screen's strip still says it: the card is not a live region, so a screen
// reader hears each change once, and the person can hide the card to read the log under it and act from the strip.
// A phone opens the two together, and leaves out of the strip what the card says (rowsSaidByCard).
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

// FrameBehaviour is what every card does the same way: take the focus, and hide (NoticeFrame).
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
