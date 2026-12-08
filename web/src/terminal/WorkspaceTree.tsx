import type { PaneEdge } from "../splitView/layout";
import type { SplitGroup } from "../splitView/splitGroups";
import { useEffect, useMemo, useRef, useState } from "react";
import type { HostEntry } from "../api/config";
import type { TerminalSession, TerminalSessionPlace } from "../api/terminalSessions";
import { defaultWorkspaceId, type TerminalWorkspace } from "../api/terminalWorkspaces";
import { useTranslate } from "../i18n/context";
import { HostPickerDialog } from "../shell/HostPickerDialog";
import type { DirectDestinationActions } from "../shell/useDirectDestinationActions";
import type { SessionShortcutRequest } from "../shell/useAppShortcuts";
import { ActionMenu, type ActionMenuItem } from "../ui/ActionMenu";
import { keepMachineState, keepMachineStateJSON, parseMachineStateJSON } from "../settings/machineState";
import { interfaceState, useThisMachineSettings } from "../settings/settingsStore";
import { Icon } from "../ui/icons";
import { Notice } from "../ui/surface";
import { localShellChoice } from "./localShellChoice";
import { commandTargetsForWorkspace } from "./commands/workspaceCommandTargets";
import { terminalCommandApiFor } from "./commands/commandApi";
import { WorkspaceCommandCenter } from "./commands/WorkspaceCommandCenter";
import { closeConcernOf, type CloseConcern } from "./closeConcern";
import { SessionCloseConfirmation } from "./SessionCloseConfirmation";
import { useSessionClosing } from "./sessionClosingContext";
import { SessionList } from "./SessionList";
import { sessionSlotsLeft, type TerminalSessionsState } from "./sessions";
import type { UnreadSessions } from "./terminalNotifications";
import type { SeenProgramStatus } from "./programStatus";
import type { TerminalWorkspacesState } from "./useTerminalWorkspaces";
import { DeleteWorkspaceDialog, WorkspaceNameDialog } from "./WorkspaceDialogs";
import { WorkspaceRow } from "./WorkspaceRow";
import {
  beforeIdForWorkspaceMove,
  groupSessionsByWorkspace,
  workspaceDisplayName,
  type WorkspacePlace,
} from "./workspaceGrouping";
import { holdSession, useHeldSession } from "./useHeldSession";
import { useWorkspaceReorderDrag } from "./useWorkspaceReorderDrag";
import { IconButton } from "../ui/IconButton";
import { hintText } from "../ui/form";
import { activitySessions, type RunTargetActivitySource } from "./sessionActivity";
import { SessionHoverCardLayer } from "./SessionHoverCardLayer";
import { SessionActivityList, type ActivitySelection } from "./SessionActivityList";
import { useRevealSessionRow, type SessionRowReveal } from "./useRevealSessionRow";
import { keepSessionListGrouping, useSessionListGrouping } from "./sessionListGrouping";

type WorkspaceTreeProps = {
  workspaces: TerminalWorkspacesState;
  terminalSessions: TerminalSessionsState;
  // sessions are every session in the engine's list order.
  sessions: TerminalSession[];
  selected: string | null;
  splitGroupBySession?: ReadonlyMap<string, SplitGroup>;
  unreadBySession?: UnreadSessions;
  seenProgramStatus?: SeenProgramStatus;
  onSelect: (id: string) => void;
  canSplitSession?: (id: string, edge: PaneEdge) => boolean;
  splitLacksRoom?: (id: string, edge: PaneEdge) => boolean;
  onSplitSession?: (id: string, edge: PaneEdge) => void;
  onRemoveSessionFromSplit?: (id: string) => void;
  onDuplicate: (id: string) => void;
  // aliases/hosts feed the same picker SFTP uses, so a new session starts
  // from one dialog whether it is a local shell or an SSH host.
  aliases?: string[];
  hosts?: HostEntry[];
  onOpenShell: (workspaceId: string) => void;
  onConnect?: (alias: string, workspaceId: string) => void;
  // directDestination is what the new session's search does with a user@host[:port] typed into it.
  directDestination?: DirectDestinationActions | undefined;
  // runTarget is the SSH alias of the engine the shells open on, or null for
  // this machine.
  runTarget?: string | null;
  // loading says the engine in use has not answered yet, so the tree does not show what it holds.
  loading?: boolean;
  // sessionShortcut は、押すたびに1回、新しいセッションの選択を開くか、セッションを閉じる（作業中のものがあれば
  // 先に確かめる）。
  sessionShortcut?: SessionShortcutRequest | null;
  // activitySources は、状態ごとの並びに出す、sshc エンジンごとのセッション（useActivitySources）。無ければ、この木の
  // セッションだけを出す。
  activitySources?: readonly RunTargetActivitySource[];
  // onShowSessionOnRunTarget は、状態ごとの並びで押した、ほかのエンジンのセッションを開く。
  onShowSessionOnRunTarget?: (selection: ActivitySelection) => void;
  // revealSession は、セッションの履歴の戻る・進むで着いたセッション。その行を見える位置へ送る。
  revealSession?: SessionRowReveal | null;
};

type NameRequest = { kind: "create" } | { kind: "rename"; workspace: TerminalWorkspace };

// collapsedOf is the workspaces folded in the tree, kept in this machine's state.
function collapsedOf(stored: unknown): Set<string> {
  return new Set(Array.isArray(stored) ? stored.filter((id): id is string => typeof id === "string") : []);
}

// The sidebar's sessions, grouped by workspace in the engine's order, which a
// workspace's menu or a drag of its row changes. Hidden workspaces, where
// `sshc terminal create` puts what agents open, stay out of the tree unless the
// heading's menu shows them.
export function WorkspaceTree({
  workspaces,
  terminalSessions,
  sessions,
  selected,
  splitGroupBySession,
  unreadBySession = new Set(),
  seenProgramStatus = new Map(),
  onSelect,
  canSplitSession,
  splitLacksRoom,
  onSplitSession,
  onRemoveSessionFromSplit,
  onDuplicate,
  runTarget = null,
  loading = false,
  aliases = [],
  hosts = [],
  onOpenShell,
  onConnect,
  directDestination,
  sessionShortcut = null,
  activitySources,
  onShowSessionOnRunTarget,
  revealSession = null,
}: WorkspaceTreeProps) {
  const t = useTranslate();
  const grouping = useSessionListGrouping();
  // 並べ方を切り替えたあとだけ、新しい並びをフェードで出す。開いたときの一覧は、ほかの部分と一緒にそのまま出す。
  const [groupingSwitched, setGroupingSwitched] = useState(false);
  // Both follow this machine's state, which a change here updates at once.
  // たたんだワークスペースと隠したものを出すかは、このマシンの画面の状態に残す。
  const settings = useThisMachineSettings();
  const showHidden = interfaceState(settings.document, "showHiddenTerminalWorkspaces") === "true";
  const collapsedState = interfaceState(settings.document, "collapsedTerminalWorkspaces");
  const collapsed = useMemo(() => collapsedOf(parseMachineStateJSON(collapsedState, [])), [collapsedState]);
  const [pickerWorkspace, setPickerWorkspace] = useState<string | null>(null);

  // directInPicker closes the picker and opens the session in the workspace the picker was opened for.
  function directInPicker(): DirectDestinationActions | undefined {
    if (directDestination === undefined) return undefined;
    const { connect, saveAndConnect, aliasFor } = directDestination;
    const workspaceId = pickerWorkspace ?? defaultWorkspaceId;
    return {
      aliasFor,
      connect: (destination) => {
        setPickerWorkspace(null);
        connect(destination, workspaceId);
      },
      saveAndConnect: saveAndConnect === undefined ? undefined : (destination) => {
        setPickerWorkspace(null);
        saveAndConnect(destination, workspaceId);
      },
    };
  }
  const [nameRequest, setNameRequest] = useState<NameRequest | null>(null);
  const [deleting, setDeleting] = useState<{ workspace: TerminalWorkspace; sessionCount: number } | null>(null);
  const [broadcasting, setBroadcasting] = useState<TerminalSession[] | null>(null);
  // heldSession は、ドラッグでつかんでいるセッションである。この木の行のほか、ターミナルの見出しと Split views の
  // 行からもつかむので、木の外と共有する状態から読む。
  const heldSession = useHeldSession()?.sessionId ?? null;
  // 閉じる前に確かめているセッション。閉じるショートカットの対象の行はたたんだワークスペースにあることもあるので、
  // 行の一覧ではなくここで確かめる。
  const [confirmingClose, setConfirmingClose] = useState<{ session: TerminalSession; concern: CloseConcern } | null>(null);
  const sessionClosing = useSessionClosing();
  const answeredShortcut = useRef(sessionShortcut?.serial ?? 0);
  const newSessionTrigger = useRef<HTMLButtonElement>(null);

  const groups = groupSessionsByWorkspace(workspaces.workspaces, sessions, showHidden);
  // everySource は、状態ごとの並びと、行に載せたときのカードが読む、sshc エンジンごとのセッションである。
  const everySource = activitySources ?? [{ runTarget, sessions, workspaces: workspaces.workspaces, unread: unreadBySession, seenProgramStatus }];

  // showSession は、行やカードで押したセッションを開く。ほかのリモートセッションのセッションなら、そちらへ切り替える。
  function showSession(selection: ActivitySelection) {
    if (selection.runTarget === runTarget) onSelect(selection.sessionId);
    else onShowSessionOnRunTarget?.(selection);
  }
  // Sessions with an unread notification, in the order the sidebar shows them.
  const unreadInOrder = groups.flatMap((group) => group.sessions).filter((session) => unreadBySession.has(session.id));

  // openNextUnread opens the unread session after the selected one, going round to the first,
  // and opens its workspace if it is folded.
  function openNextUnread() {
    const after = unreadInOrder.findIndex((session) => session.id === selected) + 1;
    const next = unreadInOrder[after % unreadInOrder.length];
    if (next === undefined) return;
    if (collapsed.has(next.workspaceId)) toggleCollapsed(next.workspaceId);
    onSelect(next.id);
  }
  const atSessionLimit = sessionSlotsLeft({ sessions, maxSessions: terminalSessions.maxSessions }) === 0;
  const canOpenSession = !terminalSessions.busy && !atSessionLimit;
  const moveTargets = workspaces.workspaces.map((workspace) => ({ id: workspace.id, label: workspaceDisplayName(t, workspace) }));
  const selectedWorkspace = sessions.find((session) => session.id === selected)?.workspaceId;
  const newSessionWorkspace = groups.some((group) => group.workspace.id === selectedWorkspace)
    ? selectedWorkspace ?? defaultWorkspaceId
    : defaultWorkspaceId;
  // requestClose は、行の ×、閉じるショートカット、コマンド検索から閉じる。作業中・待っている・まだ見ていないものが
  // あるときだけ確かめる。ほかはすぐ閉じ、閉じた知らせから取り消せる。
  function requestClose(session: TerminalSession, skipConfirmation: boolean) {
    const concern = closeConcernOf(session, { unreadBySession, seenProgramStatus });
    if (concern === null || skipConfirmation) closeNow(session.id);
    else setConfirmingClose({ session, concern });
  }
  function closeNow(id: string) {
    if (sessionClosing === null) void terminalSessions.close(id);
    else sessionClosing.closeSession(id);
  }
  const requestCloseRef = useRef(requestClose);
  requestCloseRef.current = requestClose;
  useEffect(() => {
    if (sessionShortcut === null || sessionShortcut.serial === answeredShortcut.current) return;
    answeredShortcut.current = sessionShortcut.serial;
    if (sessionShortcut.action === "newSession") {
      setPickerWorkspace(newSessionWorkspace);
      return;
    }
    const session = sessions.find((candidate) => candidate.id === sessionShortcut.sessionId);
    if (session !== undefined) requestCloseRef.current(session, false);
  }, [sessionShortcut, newSessionWorkspace, sessions]);
  // 木に出していないワークスペース（隠したもの）のセッションも、ターミナルの見出しからつかめる。
  const heldSessionWorkspace = heldSession === null
    ? null
    : sessions.find((session) => session.id === heldSession)?.workspaceId ?? null;

  function moveWorkspace(workspaceId: string, place: WorkspacePlace) {
    const allWorkspaceIds = workspaces.workspaces.map((workspace) => workspace.id);
    void workspaces.move(workspaceId, beforeIdForWorkspaceMove(allWorkspaceIds, workspaceId, place));
  }
  const workspaceDrag = useWorkspaceReorderDrag(moveWorkspace);

  function moveSession(sessionId: string, place: TerminalSessionPlace) {
    holdSession(null);
    void terminalSessions.moveSession(sessionId, place);
  }

  // この木の行からつかんだセッションは、並べ替えるか別のワークスペースへ移すだけで、分割表示からは外さない。
  function holdRowSession(sessionId: string | null) {
    holdSession(sessionId === null ? null : { sessionId, fromSplit: false });
  }

  const localChoices = useMemo(() => [localShellChoice(t, runTarget)], [runTarget, t]);

  function toggleShowHidden() {
    keepMachineState("showHiddenTerminalWorkspaces", showHidden ? "" : "true");
  }

  function toggleCollapsed(id: string) {
    const next = new Set(collapsed);
    if (!next.delete(id)) next.add(id);
    keepMachineStateJSON("collapsedTerminalWorkspaces", [...next]);
  }

  const treeRef = useRef<HTMLDivElement>(null);
  // 戻る・進むで着いたセッションが、たたんだワークスペースの中にあれば開く。状態ごとの並びにはワークスペースが無い。
  const expandWorkspaceOf = (sessionId: string) => {
    const workspaceId = sessions.find((session) => session.id === sessionId)?.workspaceId;
    if (grouping === "workspace" && workspaceId !== undefined && collapsed.has(workspaceId)) toggleCollapsed(workspaceId);
  };
  useRevealSessionRow({ request: revealSession, listRef: treeRef, expandWorkspaceOf });

  // Moving up and down steps over the workspaces the tree shows; hidden ones left out of it keep their places.
  function workspaceActions(workspace: TerminalWorkspace, members: TerminalSession[], index: number): ActionMenuItem[] {
    const above = groups[index - 1]?.workspace.id;
    const below = groups[index + 1]?.workspace.id;
    const items: ActionMenuItem[] = [
      { label: t("workspace.rename"), onSelect: () => setNameRequest({ kind: "rename", workspace }) },
      {
        label: workspace.hidden ? t("workspace.show") : t("workspace.hide"),
        onSelect: () => void workspaces.update(workspace.id, { hidden: !workspace.hidden }),
      },
      {
        label: t("terminal.moveUp"),
        disabled: above === undefined,
        onSelect: () => {
          if (above !== undefined) moveWorkspace(workspace.id, { targetId: above, side: "before" });
        },
      },
      {
        label: t("terminal.moveDown"),
        disabled: below === undefined,
        onSelect: () => {
          if (below !== undefined) moveWorkspace(workspace.id, { targetId: below, side: "after" });
        },
      },
    ];
    // The tree shows the sessions of one run target, so a broadcast stays within it.
    items.push({
      label: t("workspace.broadcast"),
      disabled: !members.some((session) => session.state === "connected"),
      onSelect: () => setBroadcasting(members),
    });
    if (!workspace.builtIn) {
      items.push({
        label: t("workspace.delete"),
        tone: "danger",
        onSelect: () => setDeleting({ workspace, sessionCount: members.length }),
      });
    }
    return items;
  }

  const headingActions: ActionMenuItem[] = [
    { label: showHidden ? t("workspace.hideHidden") : t("workspace.showHidden"), onSelect: toggleShowHidden },
  ];

  return (
    <div ref={treeRef} className="flex flex-col gap-0.5">
      {/* 見出しは、セッションがその下をスクロールしても、サイドバーの一覧の上に残す。見出しのボタンにいつも手が届くようにするため。
          スマホの組み方では、木の行とボタン（この見出し、ワークスペース、セッション）の高さを、ふつうの 44px ではなく
          36px にして、画面に多くのセッションを収める。ボタンの幅は 44px のまま（index.css の data-touch-dense）。 */}
      <div className="sticky top-0 z-[2] mt-3.5 flex items-center bg-sidebar pr-1 md:pb-2.5 md:pt-1">
        {/* 未読のバッジと3つのボタンが並ぶと幅が足りないことがあるので、見出しの語のほうを縮める。 */}
        <span aria-hidden="true" className="block min-w-0 grow truncate px-2 text-xs text-ink-faint">
          {grouping === "status" ? t("sessionActivity.heading") : t("workspace.heading")}
        </span>
        {unreadInOrder.length === 0 ? null : (
          <button data-press-shrink=""
            type="button"
            data-touch-dense
            title={t("terminal.openNextUnread")}
            onClick={openNextUnread}
            // tag-exempt: バッジの形をした、押すと次の未読へ移るボタン。スマホでは指で押せる高さを持つので Tag にしない。
            className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-full bg-notice px-1.5 text-2xs text-notice-ink hover:brightness-110 md:min-h-5"
          >
            <span aria-hidden="true" className="size-1.5 rounded-full bg-notice-ink" />
            {t("terminal.unreadCount", { count: String(unreadInOrder.length) })}
          </button>
        )}
        <IconButton label={t("sessionActivity.groupByStatus")} size="row" dense tone="plain"
          aria-pressed={grouping === "status"}
          className={grouping === "status" ? "bg-select-fill text-accent" : "text-ink-muted hover:text-ink"}
          onClick={() => {
            setGroupingSwitched(true);
            keepSessionListGrouping(grouping === "status" ? "workspace" : "status");
          }}>
          <Icon name="sessionActivity" className="size-3.5" />
        </IconButton>
        {/* 状態ごとの並びにワークスペースは出ないので、作るボタンも出さない。 */}
        {grouping === "status" ? null : (
          <IconButton label={t("workspace.create")} size="row" dense
            disabled={workspaces.maxWorkspaces > 0 && workspaces.workspaces.length >= workspaces.maxWorkspaces}
            onClick={() => setNameRequest({ kind: "create" })}>
            <Icon name="plus" className="size-3.5" />
          </IconButton>
        )}
        <ActionMenu
          label={t("workspace.headingActions")}
          items={headingActions}
          triggerSize="row"
          triggerTouchDense
          iconClassName="size-3.5"
        />
      </div>
      {terminalSessions.problem === "" ? null : <Notice tone="danger" compact onDismiss={terminalSessions.dismissProblem}>{terminalSessions.problem}</Notice>}
      {workspaces.problem === "" ? null : <Notice tone="danger" compact onDismiss={workspaces.dismissProblem}>{workspaces.problem}</Notice>}
      <SessionHoverCardLayer
        runTarget={runTarget}
        entries={activitySessions({ sources: everySource, showHidden: true, t })}
        onSelect={(entry) => showSession({ runTarget: entry.runTarget, sessionId: entry.session.id })}
      >
      <div key={grouping} className={groupingSwitched ? "sshc-session-list-switched" : ""}>
        {grouping === "status" ? (
          <SessionActivityList
            sources={everySource}
            showHidden={showHidden}
            selected={selected === null ? null : { runTarget, sessionId: selected }}
            onSelect={showSession}
          />
        ) : (
          <ul aria-label={t("workspace.heading")} className="flex flex-col gap-0.5">
            {groups.map(({ workspace, sessions: members }, index) => {
              const name = workspaceDisplayName(t, workspace);
              const expanded = !collapsed.has(workspace.id);
              const held = workspaceDrag.heldWorkspaceId === workspace.id;
              const dropSide = workspaceDrag.dropPlace?.targetId === workspace.id && !held ? workspaceDrag.dropPlace.side : null;
              return (
                // A hidden workspace shown on request is dimmed, sessions and all.
                <li
                  key={workspace.id}
                  {...workspaceDrag.dropTargetProps(workspace.id)}
                  className={`relative not-first:mt-0.5 md:not-first:mt-1.5 ${held ? "opacity-40" : workspace.hidden ? "opacity-60" : ""}`}
                >
                  {/* The line sits in the gap between workspaces, where the dragged one would go. */}
                  {dropSide === null ? null : (
                    <span aria-hidden="true" className={`absolute inset-x-2 z-[2] block h-0.5 rounded-full bg-accent ${dropSide === "before" ? "-top-1" : "-bottom-1"}`} />
                  )}
                  {/* Like the group headings of the connection list, a workspace's name stays under the Workspaces
                      heading while its sessions scroll by, and gives way to the next workspace's. The offset is the
                      heading's height (36px on a phone). */}
                  <div className="sticky top-9 z-[1] bg-sidebar md:top-[34px]">
                  <WorkspaceRow
                    name={name}
                    sessionCount={members.length}
                    hidden={workspace.hidden}
                    expanded={expanded}
                    unread={members.some((session) => unreadBySession.has(session.id))}
                    canOpenSession={canOpenSession}
                    actions={workspaceActions(workspace, members, index)}
                    onToggle={() => toggleCollapsed(workspace.id)}
                    onNewSession={() => setPickerWorkspace(workspace.id)}
                    acceptsSession={heldSessionWorkspace !== null && heldSessionWorkspace !== workspace.id}
                    onDropSession={(id) => moveSession(id, { workspaceId: workspace.id, beforeId: null })}
                    dragSourceProps={workspaceDrag.dragSourceProps(workspace.id)}
                  />
                  </div>
                  {expanded ? (
                    <div className="pl-1">
                      <SessionList
                        sessions={members}
                        selected={selected}
                        {...(splitGroupBySession === undefined ? {} : { splitGroupBySession })}
                        atSessionLimit={atSessionLimit}
                        busy={terminalSessions.busy}
                        unreadBySession={unreadBySession}
                        seenProgramStatus={seenProgramStatus}
                        onSelect={onSelect}
                        {...(canSplitSession === undefined ? {} : { canSplitSession })}
                        {...(splitLacksRoom === undefined ? {} : { splitLacksRoom })}
                        {...(onSplitSession === undefined ? {} : { onSplitSession })}
                        {...(onRemoveSessionFromSplit === undefined ? {} : { onRemoveSessionFromSplit })}
                        onClose={requestClose}
                        onRename={terminalSessions.rename}
                        onUnpinTitle={(id) => terminalSessions.unpinTitle?.(id) ?? Promise.resolve(false)}
                        onChangeNotifications={(id, change) => void terminalSessions.changeNotifications?.(id, change)}
                        onDuplicate={onDuplicate}
                        moveTargets={moveTargets}
                        onMoveToWorkspace={(id, target) => moveSession(id, { workspaceId: target, beforeId: null })}
                        heldSessionId={heldSession}
                        onHoldSession={holdRowSession}
                        onMove={(id, beforeId) => moveSession(id, { workspaceId: workspace.id, beforeId })}
                      />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      </SessionHoverCardLayer>
      {loading ? <SessionRowsSkeleton /> : null}
      <button
        ref={newSessionTrigger}
        type="button"
        disabled={!canOpenSession}
        onClick={() => setPickerWorkspace(newSessionWorkspace)}
        className="sshc-focus-inset mt-1.5 flex min-h-10 w-full min-w-0 items-center gap-2.5 rounded-md px-2 text-left text-ui text-accent hover:bg-hover md:min-h-[30px]"
      >
        <Icon name="plus" className="size-3.5" aria-hidden="true" />
        {t("terminal.newSession")}
      </button>
      {atSessionLimit ? <p className={`px-2 ${hintText}`}>{t("terminal.limitReached", { max: terminalSessions.maxSessions })}</p> : null}
      <HostPickerDialog
        open={pickerWorkspace !== null}
        heading={t("terminal.newSession")}
        aliases={aliases}
        hosts={hosts}
        local={localChoices}
        returnFocusRef={newSessionTrigger}
        direct={directInPicker()}
        onChoose={(alias) => {
          setPickerWorkspace(null);
          onConnect?.(alias, pickerWorkspace ?? defaultWorkspaceId);
        }}
        onChooseLocal={() => {
          setPickerWorkspace(null);
          onOpenShell(pickerWorkspace ?? defaultWorkspaceId);
        }}
        onClose={() => setPickerWorkspace(null)}
      />
      {nameRequest === null ? null : (
        <WorkspaceNameDialog
          heading={nameRequest.kind === "create" ? t("workspace.create") : t("workspace.rename")}
          submitLabel={nameRequest.kind === "create" ? t("workspace.createConfirm") : t("workspace.renameConfirm")}
          initialName={nameRequest.kind === "create" ? "" : nameRequest.workspace.name}
          allowEmpty={nameRequest.kind === "rename" && nameRequest.workspace.builtIn}
          onCancel={() => setNameRequest(null)}
          onSubmit={(name) => {
            setNameRequest(null);
            if (nameRequest.kind === "create") void workspaces.create(name);
            else void workspaces.update(nameRequest.workspace.id, { name });
          }}
        />
      )}
      {deleting === null ? null : (
        <DeleteWorkspaceDialog
          name={workspaceDisplayName(t, deleting.workspace)}
          sessionCount={deleting.sessionCount}
          destinationName={moveTargets.find((target) => target.id === defaultWorkspaceId)?.label ?? ""}
          onCancel={() => setDeleting(null)}
          onDelete={() => {
            setDeleting(null);
            void workspaces.remove(deleting.workspace.id);
          }}
        />
      )}
      {broadcasting === null ? null : (
        <WorkspaceCommandCenter paneTargets={commandTargetsForWorkspace(broadcasting)} api={terminalCommandApiFor(runTarget)} onClose={() => setBroadcasting(null)} />
      )}
      {confirmingClose === null ? null : (
        <SessionCloseConfirmation
          session={confirmingClose.session}
          concern={confirmingClose.concern}
          onCancel={() => setConfirmingClose(null)}
          onConfirm={() => {
            closeNow(confirmingClose.session.id);
            setConfirmingClose(null);
          }}
        />
      )}
    </div>
  );
}

// SessionRowsSkeleton stands where the sessions will be listed. What is being waited for is said once, by the run
// target switcher under this list.
function SessionRowsSkeleton() {
  return (
    <div aria-hidden="true" data-session-rows-skeleton className="flex flex-col gap-2.5 px-2 py-2">
      <div className="sshc-skeleton h-3 w-4/5 rounded-md" />
      <div className="sshc-skeleton h-3 w-3/5 rounded-md" />
      <div className="sshc-skeleton h-3 w-2/3 rounded-md" />
    </div>
  );
}
