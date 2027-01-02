import { useState, type DragEvent } from "react";
import type { TerminalSession } from "../api/terminalSessions";
import { useTranslate } from "../i18n/context";
import { useMouseDesktop } from "../terminal/mouseDesktop";
import { ActionMenu, revealOnHoverAtPcSize } from "../ui/ActionMenu";
import { ActionMenuPanel } from "../ui/ActionMenuPanel";
import { Icon } from "../ui/icons";
import { IconButton } from "../ui/IconButton";
import { rowMenuOpenedAt, type RowMenu } from "../ui/rowMenu";
import { draggableCursor } from "../ui/dragAndDropLook";
import { SessionDestinationLine } from "../terminal/SessionDestinationLine";
import { sessionDragMimeType } from "../terminal/sessionDrag";
import { holdSession } from "../terminal/useHeldSession";
import { programProgressText, rowProgramProgress } from "../terminal/programProgress";
import { rowProgramStatus, type SeenProgramStatus } from "../terminal/programStatus";
import { SessionMarker } from "../terminal/SessionMarker";
import { SessionNumber } from "../terminal/SessionNumber";
import { useNumberedDisplayTitle } from "../terminal/sessionNumbersContext";
import type { UnreadSessions } from "../terminal/terminalNotifications";
import { terminalDisplayTitle } from "../terminal/terminalPresentation";
import { paneSessionIds } from "./layout";
import type { SplitGroup } from "./splitGroups";
import { SplitLayoutMap } from "./SplitLayoutMap";

// The split groups in the sidebar. Each group shows how its panes are arranged and, under it,
// the sessions it holds, so it is clear what opening it will show.
export function SplitGroupList({ groups, sessions, selected, unreadBySession = new Set(), seenProgramStatus = new Map(), onSelect, onSelectSession, onDissolve }: {
  groups: SplitGroup[];
  sessions: TerminalSession[];
  selected: number | null;
  unreadBySession?: UnreadSessions;
  seenProgramStatus?: SeenProgramStatus;
  onSelect: (number: number) => void;
  // onSelectSession opens a session of a group, which shows the group with that pane focused.
  onSelectSession: (sessionId: string) => void;
  onDissolve: (number: number) => void;
}) {
  const t = useTranslate();
  // マウスで操作する PC の画面では、行の［…］（中身は［解除］だけ）の代わりに［解除］のボタンを置き、メニューは右クリックで開く。
  const dissolveInRow = useMouseDesktop();
  const sessionById = new Map(sessions.map((session) => [session.id, session]));
  if (groups.length === 0) return null;
  return (
    // data-split-groups は、分割表示からつかんだセッションを落としても何も変えない範囲の印である（useSplitReleaseDrop）。
    <div data-split-groups>
      {/* Like the Workspaces heading below and the group headings of the connection list, this heading stays at
          the top of the sidebar's list while its rows scroll under it, until the Workspaces heading takes its place. */}
      <span aria-hidden="true" className="sticky top-0 z-[2] block bg-sidebar px-2 pb-1 pt-[18px] text-xs text-ink-faint">{t("splitView.heading")}</span>
      <ul aria-label={t("splitView.heading")} className="flex flex-col gap-0.5">
        {groups.map((group) => (
          <SplitGroupRow key={group.number} group={group} selected={selected === group.number} dissolveInRow={dissolveInRow}
            members={paneSessionIds(group.view.root).flatMap((id) => {
              const session = sessionById.get(id);
              return session === undefined ? [] : [session];
            })}
            unreadBySession={unreadBySession}
            seenProgramStatus={seenProgramStatus}
            onSelect={() => onSelect(group.number)} onSelectSession={onSelectSession} onDissolve={() => onDissolve(group.number)} />
        ))}
      </ul>
    </div>
  );
}

function SplitGroupRow({ group, members, selected, dissolveInRow, unreadBySession, seenProgramStatus, onSelect, onSelectSession, onDissolve }: {
  group: SplitGroup;
  members: TerminalSession[];
  dissolveInRow: boolean;
  selected: boolean;
  unreadBySession: UnreadSessions;
  seenProgramStatus: SeenProgramStatus;
  onSelect: () => void;
  onSelectSession: (sessionId: string) => void;
  onDissolve: () => void;
}) {
  const t = useTranslate();
  const numberedDisplayTitle = useNumberedDisplayTitle();
  const [menu, setMenu] = useState<RowMenu | null>(null);
  const name = t("splitView.groupName", { number: group.number });
  const actions = [{ label: t("splitView.dissolve"), onSelect: onDissolve }];
  // The shown group's active pane is the one typing goes to. Its row is framed like that pane on the screen.
  const activeSessionId = selected ? group.view.activeSessionId : null;
  return (
    <li data-split-group={group.number}>
      <div
        onContextMenu={(event) => {
          event.preventDefault();
          setMenu(rowMenuOpenedAt(event, { id: name, besideButton: !dissolveInRow }));
        }}
        className={`group/row flex items-center rounded-md pr-1 ${selected ? "bg-select-fill text-ink" : "text-ink-muted hover:bg-hover"}`}
      >
        <button type="button" aria-label={name} aria-current={selected ? "true" : undefined} onClick={onSelect}
          className="flex min-h-10 min-w-0 grow items-center gap-2.5 pl-2 text-left md:min-h-[30px]">
          <SplitLayoutMap root={group.view.root} className="h-[18px] w-[26px]" />
          <span title={name} className="min-w-0 grow truncate text-ui">{name}</span>
          {/* Only the number: the rows below say what they are. */}
          <span aria-hidden="true" className="shrink-0 text-2xs text-ink-faint">{members.length}</span>
        </button>
        {dissolveInRow ? (
          <IconButton label={t("splitView.dissolveGroup", { name })} size="compact" tone="faint" className={`ml-1 ${revealOnHoverAtPcSize}`} onClick={onDissolve}>
            <Icon name="close" className="size-3.5" />
          </IconButton>
        ) : (
          <ActionMenu
            label={t("splitView.groupActions", { name })}
            items={actions}
            open={menu !== null && menu.point === null}
            onOpenChange={(open) => setMenu(open ? { id: name, point: null } : null)}
            triggerSize="compact"
            triggerTone="faint"
            triggerClassName="ml-1"
            iconClassName="size-3.5"
          />
        )}
      </div>
      {/* 行の外に置く。メニューの上の右クリックが行へ伝わって、開き直さないようにする。 */}
      {menu?.point == null ? null : (
        <ActionMenuPanel label={t("splitView.groupActions", { name })} items={actions} placement={{ point: menu.point }} onClose={() => setMenu(null)} />
      )}
      <ul aria-label={t("splitView.groupSessions", { name })}>
        {members.map((session) => {
          const title = numberedDisplayTitle(session);
          const active = session.id === activeSessionId;
          const programStatus = rowProgramStatus(session, seenProgramStatus);
          const programProgress = rowProgramProgress(session);
          const destinationId = `split-member-${session.id}`;
          // The progress ring is drawn for the eye only; screen readers hear it after the destination line.
          const progressId = `split-member-progress-${session.id}`;
          return (
            // A row drags like the session's row in the workspaces below: onto a pane's edge to put it there.
            // ワークスペースの一覧へ落とすと、分割表示から外れる（useSplitReleaseDrop）。
            <li key={session.id} draggable className={draggableCursor}
              onDragStart={(event: DragEvent) => {
                event.dataTransfer.setData(sessionDragMimeType, session.id);
                event.dataTransfer.effectAllowed = "move";
                holdSession({ sessionId: session.id, fromSplit: true });
              }}
              onDragEnd={() => holdSession(null)}>
              {/* The dot sits where the dots of the workspace rows below sit. */}
              <button type="button" aria-label={t("splitView.groupSession", { name, title })} aria-describedby={programProgress === null ? destinationId : `${destinationId} ${progressId}`} aria-current={active ? "true" : undefined} onClick={() => onSelectSession(session.id)}
                className={`flex min-h-10 w-full min-w-0 items-start gap-2.5 rounded-md py-1 pl-4 pr-2 text-left hover:bg-hover md:min-h-0 md:py-[3px] ${draggableCursor} ${active ? "ring-1 ring-inset ring-accent/45" : ""}`}>
                <SessionMarker session={session} unread={unreadBySession.has(session.id)} programStatus={programStatus} programProgress={programProgress} />
                {/* As in the workspace rows, the name gets the whole line and the destination is under it. */}
                <span className="min-w-0 flex-1">
                  <span className="flex min-w-0 items-center gap-1.5 text-xs leading-[18px] text-ink">
                    <span title={title} className="min-w-0 truncate">{terminalDisplayTitle(session)}</span>
                    <SessionNumber session={session} />
                  </span>
                  <SessionDestinationLine session={session} programStatus={programStatus} id={destinationId} />
                  {programProgress === null ? null : <span id={progressId} className="sr-only">{programProgressText(t, programProgress)}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </li>
  );
}
