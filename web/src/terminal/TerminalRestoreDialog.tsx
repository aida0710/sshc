import { useState } from "react";
import type { TerminalRestoreRequest, TerminalRestoreSession } from "../api/terminalRestore";
import { useTranslate } from "../i18n/context";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { CheckboxField } from "../ui/form";
import { tagClass } from "../ui/Tag";

// The list names this many sessions; the rest are counted.
const listedSessionLimit = 5;

// TerminalRestoreDialog asks, once after the engine started again, whether to
// open the sessions that were open when it stopped. Declining ends the offer:
// the engine does not ask about the same sessions again. Escape or a tap
// outside only closes the question; it comes back the next time the screen
// loads.
//
// 確認はひとりでに出るので、どのボタンにもフォーカスを置かない。ほかのつもりで打った Enter で答えないためである。
//
// 前のシェルで Claude Code が走っていたセッションには、その名前のバッジを付け、同じ会話で起動し直すかを1つの
// チェックボックスで選ばせる（既定はオン）。オフにすると、バッジは目立たない色に変わり、起動し直さないセッションが
// どれかを、その場で見せる。
export function TerminalRestoreDialog({
  sessions,
  host,
  onRestore,
  onDecline,
  onDismiss,
}: {
  sessions: readonly TerminalRestoreSession[];
  // host names the run target whose engine stopped; null for this machine.
  host: string | null;
  onRestore: (request: TerminalRestoreRequest) => Promise<unknown>;
  onDecline: () => void;
  onDismiss: () => void;
}) {
  const t = useTranslate();
  const [error, setError] = useState("");
  const [startPrograms, setStartPrograms] = useState(true);
  const listed = sessions.slice(0, listedSessionLimit);
  const unlisted = sessions.length - listed.length;
  const programs = [...new Set(sessions.flatMap((session) => session.program === undefined ? [] : [session.program]))];

  async function restore() {
    setError("");
    try {
      await onRestore({ startPrograms: programs.length > 0 && startPrograms });
    } catch {
      setError(t("terminal.restoreFailed"));
    }
  }

  return (
    <ConfirmDialog
      id="terminal-restore"
      heading={t("terminal.restoreHeading")}
      body={
        <>
          <p className="text-sm text-ink-muted">{host === null
            ? t("terminal.restoreBody", { count: sessions.length })
            : t("terminal.restoreBodyRemote", { count: sessions.length, host })}</p>
          <ul className="flex flex-col gap-1.5 text-sm">
            {listed.map((session, index) => (
              <li key={index} className="flex min-w-0 flex-col">
                <span className="flex min-w-0 items-center gap-2">
                  <span title={session.pinnedTitle ?? session.alias ?? t("terminal.restoreLocalShell")} className={`truncate text-ink ${session.pinnedTitle === undefined && session.alias !== undefined ? "font-name" : ""}`}>{session.pinnedTitle ?? session.alias ?? t("terminal.restoreLocalShell")}</span>
                  {session.program === undefined ? null : (
                    <span className={`${tagClass(startPrograms ? "accent" : "neutral")} sshc-restore-program`}>
                      {session.program}
                    </span>
                  )}
                </span>
                {session.workingDirectory === undefined ? null : (
                  // A long path is cut at its start, so the folder it ends in stays readable.
                  <span dir="rtl" title={session.workingDirectory} className="truncate text-left font-mono text-xs text-ink-muted">
                    <bdi dir="ltr">{session.workingDirectory}</bdi>
                  </span>
                )}
              </li>
            ))}
          </ul>
          {unlisted > 0 ? <p className="text-sm text-ink-muted">{t("terminal.restoreMore", { count: unlisted })}</p> : null}
          {programs.length === 0 ? null : (
            <CheckboxField label={t("terminal.restoreStartPrograms", { program: programs.join(" / ") })}
              checked={startPrograms} onChange={setStartPrograms} />
          )}
        </>
      }
      confirmKind="primary"
      confirmLabel={t("terminal.restoreConfirm")}
      busyLabel={t("busy.restoring")}
      cancelLabel={t("terminal.restoreDecline")}
      onConfirm={restore}
      onCancel={onDecline}
      onDismiss={onDismiss}
      initialFocus="panel"
      error={error}
    />
  );
}
