import { useId } from "react";
import { useTranslate } from "../i18n/context";
import { formatElapsed } from "../ui/format";
import { rowProgramProgress } from "./programProgress";
import { ActivityMessageLine } from "./ActivityMessageLine";
import { activityChangedAt, activityGroupOf, activityMessage, type ActivitySession } from "./sessionActivity";
import type { ShownActivityRow } from "./sessionActivityPresence";
import { useSessionHoverCardEnabled, useSessionHoverCardRows } from "./sessionHoverCardContext";
import { MutedSessionMark } from "./MutedSessionMark";
import { SessionMarker } from "./SessionMarker";
import { SessionTitle } from "./SessionTitle";
import { terminalDisplayTitle } from "./terminalPresentation";

const millisecondsPerSecond = 1_000;

// SessionActivityRow は、状態ごとの並びの行1つである。1行目にタイトルと、状態が変わってからの時間、2行目に
// ワークスペース（ほかのエンジンのセッションもあるときは、エンジンの名前も）、その下にプログラムの最新の文を出す。
// 行の先頭の印は、ワークスペースごとの並びの行と同じもの（11px）を同じ位置に置く。
export function SessionActivityRow({ row, entry, selected, showRunTarget, now, onSelect }: {
  row: ShownActivityRow;
  // entry は行の今の中身。消える途中の行は、消える前の中身のまま。
  entry: ActivitySession;
  selected: boolean;
  showRunTarget: boolean;
  now: number;
  onSelect: (entry: ActivitySession) => void;
}) {
  const t = useTranslate();
  const detailsId = useId();
  const { session } = entry;
  const title = terminalDisplayTitle(session);
  const changedAt = activityChangedAt(entry);
  const elapsedSeconds = changedAt === undefined ? Number.NaN : (now - Date.parse(changedAt)) / millisecondsPerSecond;
  const place = showRunTarget ? `${entry.workspaceName} · ${entry.runTarget ?? t("runTarget.thisMachine")}` : entry.workspaceName;
  const message = activityMessage(t, entry);
  const hoverCardRow = useSessionHoverCardRows();
  // 行に載せたときのカードが全文を出す画面では、title を付けない（SessionList と同じ理由）。
  const tooltips = !useSessionHoverCardEnabled();
  return (
    <li
      data-session-row={session.id}
      data-flip-key={row.key}
      data-entering={row.entering ? "" : undefined}
      data-leaving={row.leaving ? "" : undefined}
      inert={row.leaving}
      className="sshc-activity-item"
    >
      <div {...(row.leaving ? {} : hoverCardRow(session.id, entry.runTarget))}>
        <button
          type="button"
          data-touch-dense
          aria-label={title}
          aria-describedby={detailsId}
          aria-current={selected ? "true" : undefined}
          onClick={() => onSelect(entry)}
          className={`sshc-focus-inset flex w-full min-w-0 items-start gap-2.5 rounded-md py-[3px] pl-3 pr-2 text-left transition-colors ${selected ? "bg-select-fill" : "hover:bg-hover"}`}
        >
          <SessionMarker session={session} unread={entry.unread} programStatus={entry.programStatus} programProgress={rowProgramProgress(session)} />
          <span className="min-w-0 grow">
            <span className="flex min-w-0 items-baseline gap-2 text-ui leading-[18px]">
              {/* 名前は、ワークスペースごとの並びの行と同じく、プログラムの印とミュートの印を付ける。 */}
              <span className="flex min-w-0 grow items-center gap-1.5">
                <SessionTitle session={session} tooltip={tooltips} textClassName={selected ? "font-medium text-ink" : "text-ink"} />
                <MutedSessionMark muted={session.muted === true} />
              </span>
              {Number.isFinite(elapsedSeconds) ? (
                <span className="shrink-0 text-2xs tabular-nums text-ink-faint">{formatElapsed(Math.max(0, elapsedSeconds), t)}</span>
              ) : null}
            </span>
            <span id={detailsId} className="block">
              <span title={tooltips ? place : undefined} className="block truncate text-2xs leading-[14px] text-ink-faint">{place}</span>
              {message === null ? null : <ActivityMessageLine message={message} group={activityGroupOf(entry)} tooltip={tooltips} />}
            </span>
          </span>
        </button>
      </div>
    </li>
  );
}
