import { useId } from "react";
import { useTranslate } from "../i18n/context";
import { formatElapsed } from "../ui/format";
import { Tag } from "../ui/Tag";
import { rowProgramProgress } from "./programProgress";
import { activityChangedAt, activityGroupOf, activityMessage, type ActivityMessage, type ActivitySession } from "./sessionActivity";
import type { ShownActivityRow } from "./sessionActivityPresence";
import { useSessionHoverCardEnabled, useSessionHoverCardRows } from "./sessionHoverCardContext";
import { SessionMarker } from "./SessionMarker";
import { terminalDisplayTitle } from "./terminalPresentation";

const millisecondsPerSecond = 1_000;

// 枠で囲む文の色。待っているものは注意の色、失敗したものは赤の地にする。
const framedTones = {
  blocked: "border-notice-line bg-notice",
  failed: "border-danger/40 bg-danger/10",
} as const;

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
              <span title={tooltips ? title : undefined} className={`min-w-0 grow truncate text-ink ${selected ? "font-medium" : ""}`}>{title}</span>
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

// ActivityMessageLine は、プログラムの最新の文である。待っているものと失敗したものは枠で囲んで2行まで、ほかは
// 小さなカプセルに1行で出し、入りきらない分は「…」にする。全文は載せたときの吹き出しで読める。
function ActivityMessageLine({ message, group, tooltip }: { message: ActivityMessage; group: ReturnType<typeof activityGroupOf>; tooltip: boolean }) {
  if (message.framed) {
    const tone = group === "blocked" ? framedTones.blocked : framedTones.failed;
    return (
      <span title={tooltip ? message.text : undefined} data-activity-message="framed" className={`mt-1 mb-0.5 block rounded-md border px-2 py-1 text-xs leading-4 text-ink ${tone}`}>
        {/* 2行で切るのは中の字だけにする。枠に付けると、3行目が枠の余白に半分見える。 */}
        <span className="line-clamp-2">{message.text}</span>
      </span>
    );
  }
  return (
    <span data-activity-message="capsule" className="mt-1 mb-0.5 flex min-w-0">
      <Tag truncate tooltip={tooltip}>{message.text}</Tag>
    </span>
  );
}
