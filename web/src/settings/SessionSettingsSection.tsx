import { useState } from "react";
import { useTranslate } from "../i18n/context";
import type { TerminalSessionsState } from "../terminal/sessions";
import { EndingSessionsList } from "../terminal/EndingSessionsList";
import { useSessionClosing } from "../terminal/sessionClosingContext";
import { SessionNamesList } from "../terminal/SessionNamesList";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { Button } from "../ui/surface";
import { usePendingResult } from "../ui/usePendingResult";
import { ActionArea } from "../ui/ActionArea";
import { SettingsSection } from "./SettingsSection";

export type SessionSettingsState = Pick<TerminalSessionsState, "sessions" | "busy" | "closeAll">;

// Closing every terminal session at once, with a confirmation when any is still live.
export function SessionSettingsSection({ terminalSessions, showHeading }: { terminalSessions: SessionSettingsState; showHeading: boolean }) {
  const t = useTranslate();
  const [confirming, setConfirming] = useState(false);
  // terminalSessions.busy は、どこで始めたセッションの操作でも立つ。回転の印は、ここで
  // 始めた「すべて閉じる」を待つ間だけ出す。
  const closing = usePendingResult();
  const live = terminalSessions.sessions.filter((session) => session.exited === undefined).length;
  // アプリの中では、閉じる共通の入口から閉じ、［取り消す］の知らせを出す。部品だけを描くテストには入口が無い。
  const sessionClosing = useSessionClosing();
  const closeEverySession = () => closing.watch(sessionClosing === null ? terminalSessions.closeAll() : sessionClosing.closeAll());
  return (
    <SettingsSection id="settings-connections" label={t("desktop.closeAllHeading")} icon="connections" showHeading={showHeading}>
      <p className="max-w-2xl text-sm leading-6 text-ink-muted">{t("desktop.closeAllNote")}</p>
      {terminalSessions.sessions.length === 0 ? null : <div className="mt-3"><SessionNamesList sessions={terminalSessions.sessions} label={t("desktop.openSessions")} /></div>}
      <ActionArea start={(
        <p role="status" className="flex items-center gap-2 text-sm text-ink-muted">
          <span className="size-2 shrink-0 rounded-full bg-live" />
          {t("desktop.openCount", { count: terminalSessions.sessions.length })}
        </p>
      )}>
        <Button
          busy={closing.pending}
          busyLabel={t("busy.closing")}
          disabled={terminalSessions.busy || terminalSessions.sessions.length === 0}
          onClick={() => live === 0 ? closeEverySession() : setConfirming(true)}
        >
          {t("desktop.closeAll")}
        </Button>
      </ActionArea>
      {confirming ? (
        <ConfirmDialog
          id="close-all-sessions-heading"
          heading={t("desktop.closeAllHeading2", { count: String(live) })}
          body={(
            <>
              <p className="text-sm text-ink-muted">{t("desktop.closeAllBody")}</p>
              <EndingSessionsList sessions={terminalSessions.sessions} />
            </>
          )}
          confirmLabel={t("desktop.closeAllConfirm")}
          busyLabel={null}
          cancelLabel={t("desktop.closeAllCancel")}
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            closeEverySession();
          }}
        />
      ) : null}
    </SettingsSection>
  );
}
