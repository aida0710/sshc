import type { TerminalSession } from "../api/terminalSessions";
import { useTranslate } from "../i18n/context";
import { Icon } from "../ui/icons";
import { ModalShell } from "../ui/ModalShell";
import { SessionDestinationLine } from "../terminal/SessionDestinationLine";
import { useNumberedDisplayTitle } from "../terminal/sessionNumbersContext";
import { SessionTitle } from "../terminal/SessionTitle";
import { DialogHeading } from "../ui/DialogHeading";
import { ActionArea } from "../ui/ActionArea";
import { Button } from "../ui/surface";

// SplitSessionPicker は、分割に加えるセッションを選ぶ一覧である。同じ名前（「bash ~」）のセッションを見分けられるよう、行は
// サイドバーと同じく、プログラムの印と名前の下に接続先を出す。
export function SplitSessionPicker({ sessions, onSelect, onOpenNew, onClose }: {
  sessions: TerminalSession[];
  onSelect: (sessionId: string) => void;
  // onOpenNew goes on to the choice of a new session; left out while no new pane fits.
  onOpenNew?: () => void;
  onClose: () => void;
}) {
  const t = useTranslate();
  const numberedDisplayTitle = useNumberedDisplayTitle();
  return (
    <ModalShell labelledBy="split-session-heading" onDismiss={onClose} panelClassName="w-full max-w-sm">
      <DialogHeading id="split-session-heading" heading={t("splitView.chooseSession")} />
      <ul className="flex max-h-72 flex-col gap-1 overflow-y-auto">
        {sessions.map((session) => (
          <li key={session.id}>
            <button type="button" aria-label={numberedDisplayTitle(session)} aria-describedby={`split-choice-${session.id}`} onClick={() => onSelect(session.id)}
              className="flex w-full min-w-0 flex-col rounded-md px-2 py-1.5 text-left hover:bg-hover focus:bg-select-fill">
              <SessionTitle session={session} textClassName="text-sm text-ink" />
              <SessionDestinationLine session={session} id={`split-choice-${session.id}`} />
            </button>
          </li>
        ))}
        {onOpenNew === undefined ? null : (
          <li>
            <button type="button" className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm text-accent hover:bg-hover focus:bg-select-fill" onClick={onOpenNew}>
              <Icon name="plus" className="size-3.5" aria-hidden="true" />
              {t("terminal.newSession")}
            </button>
          </li>
        )}
      </ul>
      <ActionArea placement="inline">
        <Button onClick={onClose}>{t("splitView.cancel")}</Button>
      </ActionArea>
    </ModalShell>
  );
}
