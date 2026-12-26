import type { TerminalSession } from "../api/terminalSessions";
import { useTranslate } from "../i18n/context";
import { programStateLabel, programStatusTone, unfinishedProgramStatus } from "./programStatus";
import { useSessionDestination } from "./sessionDestination";
import { SessionMarker } from "./SessionMarker";
import { sessionNameFont, terminalDisplayTitle } from "./terminalPresentation";

// SessionNamesList は、本数で言ったセッションがどれかを、状態と名前と行き先で示す。プログラムが作業中かユーザーを待って
// いれば、サイドバーと同じ印を出し、その状態も文で言う。
export function SessionNamesList({ sessions, label }: { sessions: TerminalSession[]; label: string }) {
  return (
    // A long list scrolls, so it takes focus for the keyboard to scroll it.
    <ul aria-label={label} tabIndex={0} className="max-h-40 overflow-y-auto rounded-md border border-line">
      {sessions.map((session) => <SessionNameRow key={session.id} session={session} />)}
    </ul>
  );
}

function SessionNameRow({ session }: { session: TerminalSession }) {
  const t = useTranslate();
  const destination = useSessionDestination(session);
  const program = unfinishedProgramStatus(session);
  return (
    <li className="flex items-center gap-2 border-line px-2.5 py-1.5 text-sm [&+&]:border-t">
      {/* 印は、上にそろえた行の真ん中に来るための余白を上に持つ。この行は真ん中にそろえるので、その分を戻す。 */}
      <span className="-mt-[3px] flex shrink-0"><SessionMarker session={session} unread={false} programStatus={program} programProgress={null} /></span>
      <span title={terminalDisplayTitle(session)} className={`min-w-0 truncate text-ink ${sessionNameFont(session)}`}>{terminalDisplayTitle(session)}</span>
      <span className="ml-auto flex shrink-0 items-baseline gap-2 text-xs">
        {program === null ? null : <span className={programStatusTone(program)}>{programStateLabel(t, program)}</span>}
        <span className={`text-ink-muted ${destination.font}`}>{destination.text}</span>
      </span>
    </li>
  );
}
