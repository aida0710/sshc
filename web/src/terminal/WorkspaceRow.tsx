import { useEffect, useState, type DragEvent } from "react";
import { useTranslate } from "../i18n/context";
import { ActionMenu, revealOnHoverAtPcSize, type ActionMenuItem } from "../ui/ActionMenu";
import { DisclosureChevron } from "../ui/DisclosureChevron";
import { draggableCursor, dropTargetLook } from "../ui/dragAndDropLook";
import { Icon } from "../ui/icons";
import { sessionDragMimeType } from "./sessionDrag";
import { IconButton } from "../ui/IconButton";

// One workspace in the sidebar tree: opens and closes its sessions, starts a
// session in it, holds its own actions, takes a session dragged onto it from
// another workspace, and is the handle to drag the workspace itself by.
// 操作のメニューは［…］のほか、行の右クリック（タッチでは長押し）でも開く。名前の変更は、行のクリックが開閉なので
// ダブルクリックにできず、マウスで操作する PC の画面でも［…］を残す。
export function WorkspaceRow({
  name,
  sessionCount,
  hidden,
  expanded,
  unread,
  canOpenSession,
  actions,
  onToggle,
  onNewSession,
  acceptsSession,
  onDropSession,
  dragSourceProps,
}: {
  name: string;
  sessionCount: number;
  hidden: boolean;
  expanded: boolean;
  unread: boolean;
  canOpenSession: boolean;
  actions: readonly ActionMenuItem[];
  onToggle: () => void;
  onNewSession: () => void;
  // acceptsSession is true while a session from another workspace is dragged.
  acceptsSession: boolean;
  onDropSession: (sessionId: string) => void;
  // dragSourceProps start the drag of this workspace, to move it in the tree.
  dragSourceProps: { draggable: boolean; onDragStart: (event: DragEvent) => void; onDragEnd: () => void };
}) {
  const t = useTranslate();
  const [over, setOver] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    if (!acceptsSession) setOver(false);
  }, [acceptsSession]);

  function dragOver(event: DragEvent) {
    if (!acceptsSession || !event.dataTransfer.types.includes(sessionDragMimeType)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    setOver(true);
  }

  function dragLeave(event: DragEvent) {
    // Moving onto a button inside the row is not leaving it.
    if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
    setOver(false);
  }

  function drop(event: DragEvent) {
    setOver(false);
    if (!acceptsSession) return;
    const sessionId = event.dataTransfer.getData(sessionDragMimeType);
    if (sessionId === "") return;
    event.preventDefault();
    onDropSession(sessionId);
  }

  return (
    <div
      {...dragSourceProps}
      onDragEnter={dragOver}
      onDragOver={dragOver}
      onDragLeave={dragLeave}
      onDrop={drop}
      onContextMenu={(event) => {
        event.preventDefault();
        setMenuOpen(true);
      }}
      className={`group/row flex items-center gap-1 rounded-md px-1 ${draggableCursor} ${dropTargetLook({ accepts: acceptsSession, over })}`}
    >
      <button
        type="button"
        data-touch-dense
        aria-expanded={expanded}
        onClick={onToggle}
        className={`flex min-h-9 min-w-0 grow items-center gap-1 rounded-md px-0.5 text-left text-sm hover:bg-hover md:min-h-[26px] ${draggableCursor}`}
      >
        <DisclosureChevron expanded={expanded} className="size-[13px] shrink-0 text-ink-faint" />
        {/* The workspace name labels its sessions, so it stays quieter than they are. */}
        <span title={name} className="min-w-0 grow truncate text-xs font-normal text-ink-faint">{name}</span>
        {hidden ? <span className="sr-only">{t("workspace.hiddenMark")}</span> : null}
        {unread && !expanded ? (
          <span aria-label={t("terminal.unreadNotification")} className="size-2 shrink-0 rounded-full bg-notice-ink" />
        ) : null}
        <span className={`shrink-0 text-2xs text-ink-faint ${revealOnHoverAtPcSize}`}>{sessionCount}</span>
      </button>
      <IconButton
        label={t("workspace.newSessionIn", { name })}
        size="row"
        dense
        disabled={!canOpenSession}
        onClick={onNewSession}
        className={revealOnHoverAtPcSize}
      >
        <Icon name="plus" className="size-3.5" />
      </IconButton>
      <ActionMenu
        label={t("workspace.actions", { name })}
        items={actions}
        open={menuOpen}
        onOpenChange={setMenuOpen}
        triggerSize="row"
        triggerClassName={menuOpen ? "" : revealOnHoverAtPcSize}
        triggerTouchDense
        iconClassName="size-3.5"
      />
    </div>
  );
}
