import type { TerminalSession } from "../api/terminalSessions";
import { useTranslate } from "../i18n/context";
import { programStatusText, programStatusTone, type ShownProgramStatus } from "./programStatus";
import { sessionRowStatusText, sessionShowsDestination, sessionStatusText, sessionStatusTone } from "./sessionStatus";
import { useSessionDestination } from "./sessionDestination";
import { terminalDisplayTitle } from "./terminalPresentation";

// The second line of a session row, under its name: where the session connects while it is connected,
// and its state in words otherwise ("reconnecting 2/5", "exited 255", ...). While the row shows what the
// program inside said it is doing (rowProgramStatus), that takes the destination's place.
// id lets a row's button read the line as its description, since the button's name is the session's.
export function SessionDestinationLine({ session, programStatus = null, id, tooltip = true }: {
  session: TerminalSession;
  programStatus?: ShownProgramStatus | null;
  id?: string;
  // tooltip が false なら title を付けない。全文を別に出す所（行に載せたときのカード）のためである。
  tooltip?: boolean;
}) {
  const t = useTranslate();
  const destination = useSessionDestination(session);
  if (programStatus !== null) {
    return <span id={id} data-program-status-text title={tooltip ? programStatusText(t, programStatus) : undefined} className={`block truncate text-2xs leading-[14px] ${programStatusTone(programStatus)}`}>{programStatusText(t, programStatus)}</span>;
  }
  if (sessionShowsDestination(session)) {
    return <span id={id} data-session-destination title={tooltip ? destination.text : undefined} className={`block truncate text-2xs leading-[14px] text-ink-faint ${destination.font}`}>{destination.text}</span>;
  }
  // A problem is explained in sentences where the session is shown. The row has one short line under the name,
  // so it says the reason in a few words, and keeps the sentences for the tooltip.
  // 幅の狭い行なので、すぐ上の名前をくり返すと、接続の段階のほうが切れて読めなくなる。
  return (
    <span id={id} data-session-status-text title={tooltip ? sessionStatusText(t, session) : undefined} className={`block truncate text-2xs leading-[14px] ${sessionStatusTone(session)}`}>
      {sessionRowStatusText(t, session, terminalDisplayTitle(session))}
    </span>
  );
}
