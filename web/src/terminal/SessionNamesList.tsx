import type { TerminalSession } from "../api/terminalSessions";
import { useTranslate } from "../i18n/context";
import { programStateLabel, programStatusTone, unfinishedProgramStatus } from "./programStatus";
import { useSessionDestination } from "./sessionDestination";
import { SessionMarker } from "./SessionMarker";
import { SessionNumber } from "./SessionNumber";
import { useNumberedDisplayTitle } from "./sessionNumbersContext";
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
  const numberedDisplayTitle = useNumberedDisplayTitle();
  const program = unfinishedProgramStatus(session);
  return (
    <li className="flex items-center gap-2 border-line px-2.5 py-1.5 text-sm [&+&]:border-t">
      {/* 印は、上にそろえた行の真ん中に来るための余白を上に持つ。この行は真ん中にそろえるので、その分を戻す。 */}
      <span className="-mt-[3px] flex shrink-0"><SessionMarker session={session} unread={false} programStatus={program} programProgress={null} /></span>
      {/* 幅が足りないときは、長いほうから縮める。行き先の長いアドレスが、短い名前を押しつぶさないようにするためである。
          flex では縮む量が元の幅に比例し、短い名前も「…」になる。 */}
      <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,max-content)_minmax(0,max-content)] items-center justify-between gap-x-2">
        <span className="flex min-w-0 items-center gap-1.5 text-ink">
          <span title={numberedDisplayTitle(session)} className={`min-w-0 truncate ${sessionNameFont(session)}`}>{terminalDisplayTitle(session)}</span>
          <SessionNumber session={session} />
        </span>
        <span className="flex min-w-0 items-baseline gap-2 text-xs">
          {program === null ? null : <span className={`shrink-0 ${programStatusTone(program)}`}>{programStateLabel(t, program)}</span>}
          <span title={destination.text} className={`min-w-0 truncate text-ink-muted ${destination.font}`}>{destination.text}</span>
        </span>
      </div>
    </li>
  );
}
