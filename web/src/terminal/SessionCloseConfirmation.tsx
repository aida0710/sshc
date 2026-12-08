import type { TerminalSession } from "../api/terminalSessions";
import { useTranslate } from "../i18n/context";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import type { CloseConcern } from "./closeConcern";
import { programName, programStatusText, programStatusTone } from "./programStatus";
import { SessionMarker } from "./SessionMarker";

// SessionCloseConfirmation は、作業中のものがあるセッションを閉じる前に確かめる（closeConcern.ts）。どのセッションか、
// 何が動いているか（プログラムの名前と状態）を言う。行の × と、閉じるショートカット・コマンド検索から開く。
export function SessionCloseConfirmation({
  session,
  concern,
  onCancel,
  onConfirm,
}: {
  session: TerminalSession;
  concern: CloseConcern;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const t = useTranslate();
  const forwards = (session.forwards ?? []).length;
  const { program } = concern;
  return (
    <ConfirmDialog
      id="close-session-heading"
      heading={t("terminal.closeHeading", { title: session.title })}
      body={
        <>
          {program === null ? null : (
            <div data-close-program={program.state} className="flex items-start gap-2.5 rounded-md border border-line bg-well px-3 py-2">
              <span className="mt-[3px] flex shrink-0">
                <SessionMarker session={session} unread={false} programStatus={program} programProgress={null} />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-medium text-ink">{program.app === undefined ? t("terminal.closeProgramUnnamed") : programName(program.app)}</span>
                <span className={`block text-sm ${programStatusTone(program)}`}>{programStatusText(t, program)}</span>
              </span>
            </div>
          )}
          {concern.unread ? <p className="text-sm text-ink-muted">{t("terminal.closeUnread")}</p> : null}
          {forwards === 0 ? null : (
            <p className="text-sm text-ink-muted">
              {t("terminal.closeForwards", { count: String(forwards) })}
            </p>
          )}
        </>
      }
      confirmLabel={t("terminal.closeConfirm")}
      busyLabel={null}
      cancelLabel={t("terminal.closeCancel")}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}
