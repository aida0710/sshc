import { useContext } from "react";
import type { TerminalSession } from "../api/terminalSessions";
import { useTranslate } from "../i18n/context";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import type { CloseConcern } from "./closeConcern";
import { programName, programStatusText, programStatusTone } from "./programStatus";
import { SessionEngineContext } from "./sessionDestination";
import { SessionMarker } from "./SessionMarker";
import { useNumberedDisplayTitle } from "./sessionNumbersContext";
import { terminalDisplayTitle, terminalSubtitle } from "./terminalPresentation";

// SessionCloseConfirmation は、セッションを閉じる前に確かめる。どのセッションか（名前と、名前から分からなければ
// 接続先）を言い、作業中のものがあれば（closeConcern.ts）、何が動いているか（プログラムの名前と状態）も言う。行の × と、
// 閉じるショートカット・コマンド検索から開く。
export function SessionCloseConfirmation({
  session,
  concern,
  onCancel,
  onConfirm,
}: {
  session: TerminalSession;
  // concern は、作業中・待っている・まだ見ていないものである。無ければ null。
  concern: CloseConcern | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const t = useTranslate();
  const forwards = (session.forwards ?? []).length;
  const program = concern?.program ?? null;
  const title = useNumberedDisplayTitle()(session);
  const destination = terminalSubtitle(session, t, useContext(SessionEngineContext));
  return (
    <ConfirmDialog
      id="close-session-heading"
      heading={terminalDisplayTitle(session) === destination ? t("terminal.closeHeading", { title }) : t("terminal.closeHeadingAt", { title, destination })}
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
          {concern?.unread === true ? <p className="text-sm text-ink-muted">{t("terminal.closeUnread")}</p> : null}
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
