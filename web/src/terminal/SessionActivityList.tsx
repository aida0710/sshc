import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { useReducedMotion } from "../theme/motionContext";
import { FlipMoves } from "../ui/FlipMoves";
import { useCurrentTime } from "../ui/useCurrentTime";
import {
  activityRowKey,
  activitySessions,
  groupSessionsByActivity,
  type ActivityGroup,
  type RunTargetActivitySource,
} from "./sessionActivity";
import {
  activityLayoutKey,
  firstShownGroups,
  leavingKeys,
  nextShownGroups,
  shownLayoutKey,
  withoutLeftRows,
  type ShownActivityGroup,
} from "./sessionActivityPresence";
import { SessionActivityRow } from "./SessionActivityRow";
import { SessionEngineContext } from "./sessionDestination";

// 経過時間は分より細かく出さないので、30秒ごとに読み直せば、出す数が実際より1分以上遅れることは無い。
const elapsedRefreshMs = 30_000;

const groupLabels: Record<ActivityGroup, MessageKey> = {
  blocked: "sessionActivity.groupBlocked",
  failed: "sessionActivity.groupFailed",
  done: "sessionActivity.groupDone",
  working: "sessionActivity.groupWorking",
  other: "sessionActivity.groupOther",
};

export type ActivitySelection = { runTarget: string | null; sessionId: string };

// SessionActivityList は、サイドバーの状態ごとの並び（Activity）である。ワークスペースとリモートセッションを
// またいで、待っている・失敗・終わった・作業中・そのほかの順にまとめる。
//
// 行が増える・消えるときは、高さと不透明度で出入りし、まとまりの間を移るときは前の位置から滑る（FlipMoves）。
// 消えた行は、消える動きが終わるまで前の位置に残し、押せないようにする。
export function SessionActivityList({ sources, showHidden, selected, onSelect }: {
  sources: readonly RunTargetActivitySource[];
  showHidden: boolean;
  selected: ActivitySelection | null;
  onSelect: (selection: ActivitySelection) => void;
}) {
  const t = useTranslate();
  const reducedMotion = useReducedMotion();
  const now = useCurrentTime(elapsedRefreshMs);
  const entries = useMemo(() => activitySessions({ sources, showHidden, t }), [showHidden, sources, t]);
  const groups = useMemo(() => groupSessionsByActivity(entries), [entries]);
  const latest = useMemo(() => new Map(entries.map((entry) => [activityRowKey(entry), entry])), [entries]);

  // 並びの形が変わったときだけ、出している形を作り直す。中の文だけが変わったときは、行の今の中身を latest から読む。
  const layout = activityLayoutKey(groups);
  const [shown, setShown] = useState<ShownActivityGroup[]>(() => firstShownGroups(groups));
  const [shownFor, setShownFor] = useState(layout);
  if (layout !== shownFor) {
    setShownFor(layout);
    setShown(nextShownGroups(shown, groups));
  }

  const frame = useRef<HTMLDivElement>(null);
  const leaving = JSON.stringify(leavingKeys(shown));
  useLayoutEffect(() => {
    const keys = new Set(JSON.parse(leaving) as string[]);
    if (keys.size === 0) return;
    const motions = leavingMotionsOf(frame.current);
    // 動きが無ければ（動きを減らす設定、見えていないタブ）、消える途中を1コマも描かずに消す。
    if (motions.length === 0) {
      setShown((current) => withoutLeftRows(current, keys));
      return;
    }
    let current = true;
    // 消える途中の行がまた出たときは、その行の消える動きが取り消され、finished は reject する。
    void Promise.allSettled(motions.map((motion) => motion.finished)).then(() => {
      if (current) setShown((before) => withoutLeftRows(before, keys));
    });
    return () => {
      current = false;
    };
  }, [leaving]);

  const showRunTarget = sources.filter((source) => source.sessions.length > 0).length > 1;
  return (
    <div ref={frame}>
      <FlipMoves layoutKey={shownLayoutKey(shown)} reducedMotion={reducedMotion} className="flex flex-col">
        {shown.map((group) => (
          <ActivityGroupSection key={group.group} group={group} label={t(groupLabels[group.group])}>
            {group.rows.map((row) => {
              const entry = (row.leaving ? undefined : latest.get(row.key)) ?? row.entry;
              return (
                // 行ごとに sshc エンジンが違うので、画面の選んでいるエンジンではなく、行のものを渡す。
                <SessionEngineContext.Provider key={row.key} value={entry.runTarget}>
                  <SessionActivityRow
                    row={row}
                    entry={entry}
                    selected={selected !== null && selected.runTarget === entry.runTarget && selected.sessionId === entry.session.id}
                    showRunTarget={showRunTarget}
                    now={now}
                    onSelect={(chosen) => onSelect({ runTarget: chosen.runTarget, sessionId: chosen.session.id })}
                  />
                </SessionEngineContext.Provider>
              );
            })}
          </ActivityGroupSection>
        ))}
      </FlipMoves>
    </div>
  );
}

// ActivityGroupSection は、まとまり1つの見出しと行である。見出しも行と同じく出入りし、位置を滑らせる。
function ActivityGroupSection({ group, label, children }: { group: ShownActivityGroup; label: string; children: ReactNode }) {
  const headingId = useId();
  return (
    <div data-activity-group={group.group}>
      <div
        data-flip-key={`group:${group.group}`}
        data-entering={group.entering ? "" : undefined}
        data-leaving={group.leaving ? "" : undefined}
        className="sshc-activity-item"
      >
        <div>
          <h2 id={headingId} className="px-2 pt-2 pb-0.5 text-2xs font-medium text-ink-faint">{label}</h2>
        </div>
      </div>
      <ul aria-labelledby={headingId} className="flex flex-col">{children}</ul>
    </div>
  );
}

// leavingMotionsOf は、消える途中の行と見出しの、終わりのある動き（消える transition）である。見えていないタブでは
// 動きが進まないので、待たない。
function leavingMotionsOf(frame: HTMLElement | null): Animation[] {
  if (frame === null || document.hidden) return [];
  return [...frame.querySelectorAll<HTMLElement>("[data-leaving]")]
    .flatMap((element) => (typeof element.getAnimations === "function" ? element.getAnimations() : []))
    .filter((motion) => motion.effect?.getComputedTiming().endTime !== Infinity);
}

