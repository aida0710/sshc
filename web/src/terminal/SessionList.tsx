import type { PaneEdge } from "../splitView/layout";
import { SplitLayoutMap } from "../splitView/SplitLayoutMap";
import type { SplitGroup } from "../splitView/splitGroups";
import { useEffect, useId, useRef, useState, type DragEvent, type ReactNode } from "react";
import type { TerminalForward, TerminalSession } from "../api/terminalSessions";
import { useTranslate, type Translate } from "../i18n/context";
import { draggableCursor } from "../ui/dragAndDropLook";
import { describeForwardProblem } from "./forwardProblem";
import { sessionDragMimeType } from "./sessionDrag";
import { SessionDestinationLine } from "./SessionDestinationLine";
import { SessionMarker } from "./SessionMarker";
import { sessionStatusText } from "./sessionStatus";
import { programProgressText, rowProgramProgress } from "./programProgress";
import { programStatusText, rowProgramStatus, type SeenProgramStatus } from "./programStatus";
import { SessionRowActions } from "./SessionRowActions";
import { SessionRowMenu, type SessionDragActions, type WorkspaceMoveTarget } from "./SessionRowMenu";
import { useMouseDesktop } from "./mouseDesktop";
import { SessionTitle } from "./SessionTitle";
import { numberedTitle } from "./sessionNumbers";
import { useNumberedDisplayTitle, useSessionNumberOf } from "./sessionNumbersContext";
import { notificationText, type UnreadSessions } from "./terminalNotifications";
import { useShiftKeyHeld } from "../ui/useShiftKeyHeld";
import { rowMenuOpenedAt, type RowMenu } from "../ui/rowMenu";
import { useSessionClosing } from "./sessionClosingContext";
import { sessionMotionAttributes } from "./sessionMotion";
import { isImeComposing } from "../ui/imeComposition";
import { selectAllOnFocus } from "../ui/selectAllOnFocus";
import { hasBidirectionalControl } from "../ui/unicodeFormatCharacters";
import { usePendingResult } from "../ui/usePendingResult";
import { maxSessionTitleLength, withinSessionTitleLength } from "./sessionTitleLength";
import { useSessionHoverCardEnabled, useSessionHoverCardRows } from "./sessionHoverCardContext";

type SessionListProps = {
  sessions: TerminalSession[];
  selected: string | null;
  splitGroupBySession?: ReadonlyMap<string, SplitGroup>;
  // atSessionLimit is true while the engine holds as many live sessions as it
  // allows, counted over every workspace, so nothing can be duplicated.
  atSessionLimit: boolean;
  busy: boolean;
  unreadBySession?: UnreadSessions;
  seenProgramStatus?: SeenProgramStatus;
  onSelect: (id: string) => void;
  canSplitSession?: (id: string, edge: PaneEdge) => boolean;
  splitLacksRoom?: (id: string, edge: PaneEdge) => boolean;
  onSplitSession?: (id: string, edge: PaneEdge) => void;
  onRemoveSessionFromSplit?: (id: string) => void;
  // onClose は、行の × で閉じる。確かめるかは呼び手が決める。Shift を押しながらなら確かめない。
  onClose: (session: TerminalSession, skipConfirmation: boolean) => void;
  onRename: (id: string, title: string) => Promise<boolean>;
  onUnpinTitle: (id: string) => Promise<boolean>;
  onDuplicate: (id: string) => void;
  // moveTargets are every workspace a session can be moved to; a row leaves out
  // the one it is already in.
  moveTargets: readonly WorkspaceMoveTarget[];
  onMoveToWorkspace: (sessionId: string, workspaceId: string) => void;
  // heldSessionId は、ドラッグでつかんでいるセッションである。別のワークスペースの行のほか、ターミナルの見出しと
  // Split views の行からつかんだものも、この一覧が受け取る。
  heldSessionId: string | null;
  onHoldSession: (id: string | null) => void;
  // onMove は、セッションをこのワークスペースの beforeId の前へ、null なら最後へ移す。並べ替えも、
  // 別のワークスペースからドラッグしてきたセッションを入れるのも、これで行う。
  onMove: (sessionId: string, beforeId: string | null) => void;
};

// rowBodyLayout は、行の中身（印と2行の文）の並べ方である。名前を押すボタンと、名前を変える間の欄の囲みで同じにする。
const rowBodyLayout = "flex min-w-0 grow items-start gap-2.5 py-0.5 md:py-0";

function describeForward(t: Translate, forward: TerminalForward): string {
  switch (forward.kind) {
    case "agent":
      return t("terminal.forwardAgent");
    case "dynamic":
      return t("terminal.forwardDynamic", { listen: forward.listen });
    case "remote":
      return t("terminal.forwardRemote", { listen: forward.listen, to: forward.to });
    default:
      return t("terminal.forwardLocal", { listen: forward.listen, to: forward.to });
  }
}

export function SessionList({
  sessions,
  selected,
  splitGroupBySession,
  atSessionLimit,
  busy,
  unreadBySession = new Set(),
  seenProgramStatus = new Map(),
  onSelect,
  canSplitSession,
  splitLacksRoom,
  onSplitSession,
  onRemoveSessionFromSplit,
  onClose,
  onRename,
  onUnpinTitle,
  onDuplicate,
  moveTargets,
  onMoveToWorkspace,
  heldSessionId,
  onHoldSession,
  onMove,
}: SessionListProps) {
  const t = useTranslate();
  const [menu, setMenu] = useState<RowMenu | null>(null);
  const sessionClosing = useSessionClosing();
  const numberedDisplayTitle = useNumberedDisplayTitle();
  const numberOf = useSessionNumberOf();
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [renameProblem, setRenameProblem] = useState("");
  const renameSave = usePendingResult();
  const renameNote = renameProblem !== "" ? renameProblem
    : [...draft].length >= maxSessionTitleLength ? t("terminal.renameLimit", { max: String(maxSessionTitleLength) }) : "";
  const renameNoteId = useId();
  const [dropBefore, setDropBefore] = useState<string | null>(null);
  const shiftPressed = useShiftKeyHeld();
  const canDuplicate = !busy && !atSessionLimit;
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null);
  // 名前の変更はダブルクリック、並べ替え・移動・分割はドラッグでできるので、［…］を［複製］にし、右クリックのメニューに
  // ドラッグでできる操作を出さない。
  const mouseDesktop = useMouseDesktop();
  const hoverCardRow = useSessionHoverCardRows();
  // 行に載せたときのカードが全文を出す画面では、行の文に title を付けない。ブラウザのツールチップとカードが
  // 同じことを2か所に出すためである。
  const tooltips = !useSessionHoverCardEnabled();


  useEffect(() => {
    if (menu !== null && !sessions.some((session) => session.id === menu.id)) setMenu(null);
    if (renaming !== null && !sessions.some((session) => session.id === renaming)) setRenaming(null);
  }, [sessions, menu, renaming]);

  // A drag that ended over another list, or outside the tree, leaves no mark here.
  useEffect(() => {
    if (heldSessionId === null) setDropBefore(null);
  }, [heldSessionId]);

  // 動かした先のすぐ後ろのセッションの前へ置く。最後まで下げたら、後ろが無いので最後へ置く。
  function move(id: string, delta: number) {
    const order = sessions.map((session) => session.id);
    const from = order.indexOf(id);
    const to = from + delta;
    if (from < 0 || to < 0 || to >= order.length) return;
    order.splice(to, 0, ...order.splice(from, 1));
    onMove(id, order[to + 1] ?? null);
  }

  // dragActionsOf は、index 番目の行のメニューに、ドラッグの代わりに出す操作である。
  function dragActionsOf(session: TerminalSession, index: number): SessionDragActions {
    return {
      canSplit: (edge) => canSplitSession?.(session.id, edge) ?? false,
      splitLacksRoom: (edge) => splitLacksRoom?.(session.id, edge) ?? false,
      ...(onSplitSession === undefined ? {} : { onSplit: (edge: PaneEdge) => onSplitSession(session.id, edge) }),
      ...(onRemoveSessionFromSplit === undefined || !splitGroupBySession?.has(session.id) ? {} : { onRemoveFromSplit: () => onRemoveSessionFromSplit(session.id) }),
      canMoveUp: index > 0,
      canMoveDown: index < sessions.length - 1,
      onMoveUp: () => move(session.id, -1),
      onMoveDown: () => move(session.id, 1),
      moveTargets: moveTargets.filter((target) => target.id !== session.workspaceId),
      onMoveToWorkspace: (workspaceId) => onMoveToWorkspace(session.id, workspaceId),
    };
  }

  function acceptSessionDrag(event: DragEvent) {
    if (event.dataTransfer.types.includes(sessionDragMimeType)) event.preventDefault();
  }

  function acceptSessionDragBefore(event: DragEvent, sessionId: string) {
    if (!event.dataTransfer.types.includes(sessionDragMimeType)) return;
    event.preventDefault();
    setDropBefore(sessionId);
  }

  function drop(targetId: string | null) {
    const held = heldSessionId;
    onHoldSession(null);
    setDropBefore(null);
    if (held === null || held === targetId) return;
    onMove(held, targetId);
  }

  const rowsDraggable = renaming === null;
  const rowCursor = rowsDraggable ? draggableCursor : "";

  function startRename(session: TerminalSession) {
    setDraft(session.title);
    setRenameProblem("");
    setRenaming(session.id);
  }

  function stopRename() {
    setRenaming(null);
    setRenameProblem("");
  }

  // 断られたら、欄を閉じずに打った名前を残し、理由を欄の下に出す。待つ間に欄から離れても、二度目は送らない。
  async function commitRename(id: string) {
    if (renameSave.pending) return;
    const wanted = draft.trim();
    const current = sessions.find((session) => session.id === id)?.title ?? "";
    if (wanted === "" || wanted === current) {
      stopRename();
      return;
    }
    if (hasBidirectionalControl(wanted)) {
      setRenameProblem(t("nameProblem.bidirectionalControl"));
      return;
    }
    if (await renameSave.wait(onRename(id, wanted))) stopRename();
    else setRenameProblem(t("terminal.renameFailed"));
  }

  return (
    <div className="flex flex-col gap-2">
      {sessions.length === 0 ? null : (
        <ul
          aria-label={t("terminal.sessionList")}
          className="flex flex-col gap-0.5"
          onDragEnter={acceptSessionDrag}
          onDragOver={acceptSessionDrag}
          onDrop={(event: DragEvent) => {
            if (event.dataTransfer.types.includes(sessionDragMimeType)) drop(null);
          }}
        >
          {sessions.map((session, index) => {
            const splitGroup = splitGroupBySession?.get(session.id);
            const unread = unreadBySession.has(session.id);
            const programStatus = rowProgramStatus(session, seenProgramStatus);
            const programProgress = rowProgramProgress(session);
            const status = programStatus === null ? sessionStatusText(t, session) : programStatusText(t, programStatus);
            const isSelected = session.id === selected;
            const statusId = `session-status-${session.id}`;
            const marker = <SessionMarker session={session} unread={unread} programStatus={programStatus} programProgress={programProgress} />;
            // The mark carries the status and the progress for the eye; screen readers get them as the row's description.
            const statusDescription = (
              <span id={statusId} className="sr-only">
                {[
                  status,
                  ...(programProgress === null ? [] : [programProgressText(t, programProgress)]),
                  ...(unread ? [t("terminal.unreadNotification")] : []),
                ].join(" · ")}
              </span>
            );
            const details = (
              <>
                {unread && session.lastNotification !== undefined ? (
                  <span title={tooltips ? notificationText(t, session.lastNotification) : undefined} className="block truncate text-xs leading-4 text-notice-ink">
                    {notificationText(t, session.lastNotification)}
                  </span>
                ) : null}
                {(session.forwards ?? []).map((forward) => (
                  <p
                    key={`${forward.kind}:${forward.listen}:${forward.to}`}
                    title={forward.problem === "" ? describeForward(t, forward) : describeForwardProblem(t, forward.problem)}
                    className={`truncate text-2xs ${forward.problem === "" ? "text-ink-faint" : "text-notice-ink"}`}
                  >
                    {forward.problem === "" ? describeForward(t, forward) : describeForwardProblem(t, forward.problem)}
                  </p>
                ))}
              </>
            );
            // 名前を変える間も、行の中身は同じ形にする。1行目だけを名前の欄に替え、2行目（接続先か状態）は残すので、
            // 欄を開いても行の高さが変わらない。note は名前の欄の知らせ（長さの上限、断られた理由）である。
            const rowBody = (firstLine: ReactNode, note: ReactNode = null) => (
              <>
                {marker}
                <span className="min-w-0 grow">
                  {/* The name gets the whole first line; the destination (or the state) is the second. */}
                  <span className="flex min-w-0 items-center gap-1.5 text-ui leading-[18px]">{firstLine}</span>
                  <SessionDestinationLine session={session} programStatus={programStatus} tooltip={tooltips} />
                  {note}
                  {details}
                  {statusDescription}
                </span>
              </>
            );
            return (
              <li
                key={session.id}
                data-session-row={session.id}
                draggable={rowsDraggable}
                onDragStart={(event: DragEvent) => {
                  event.dataTransfer.setData(sessionDragMimeType, session.id);
                  event.dataTransfer.effectAllowed = "move";
                  onHoldSession(session.id);
                }}
                onDragEnd={() => {
                  onHoldSession(null);
                  setDropBefore(null);
                }}
                onDragEnter={(event: DragEvent) => acceptSessionDragBefore(event, session.id)}
                onDragOver={(event: DragEvent) => acceptSessionDragBefore(event, session.id)}
                onDrop={(event: DragEvent) => {
                  // A dragged workspace goes on to the workspace this row is in.
                  if (!event.dataTransfer.types.includes(sessionDragMimeType)) return;
                  event.stopPropagation();
                  drop(session.id);
                }}
                {...sessionMotionAttributes(session.id, sessionClosing?.motionOf(session.id))}
                className={`sshc-session-row relative ${rowCursor} ${heldSessionId === session.id ? "opacity-40" : ""}`}
              >
                {dropBefore === session.id && heldSessionId !== null && heldSessionId !== session.id ? (
                  <span aria-hidden="true" className="absolute inset-x-2 -top-px block h-0.5 rounded-full bg-accent" />
                ) : null}
                <div
                  {...(renaming === session.id || heldSessionId !== null ? {} : hoverCardRow(session.id))}
                  className={`group/row relative flex items-start gap-2.5 rounded-md pl-3 pr-2 transition-colors md:min-h-[30px] md:py-[3px] ${
                    shiftPressed
                      ? "bg-danger/10 hover:bg-danger/10"
                      : isSelected ? "bg-select-fill" : "hover:bg-hover"
                  }`}
                  // 右クリックか長押しで行のメニューを開く。［…］のある行は［…］の横に、［…］の代わりに［複製］を置いた行は
                  // 押した点に開く。［…］が載せたときだけ出る PC の大きさの画面をタッチで使うときも、ここが入口になる。
                  onContextMenu={renaming === session.id ? undefined : (event) => {
                    if (menu?.id === session.id) return;
                    event.preventDefault();
                    const trigger = event.currentTarget.querySelector<HTMLButtonElement>("[data-session-menu-trigger]");
                    if (trigger !== null) menuTriggerRef.current = trigger;
                    setMenu(rowMenuOpenedAt(event, { id: session.id, besideButton: trigger !== null }));
                  }}
                >
                  {renaming === session.id ? (
                    <div className={rowBodyLayout}>
                      {rowBody(
                        <input
                          autoFocus
                          onFocus={selectAllOnFocus}
                          aria-label={t("terminal.renameLabel", { title: numberedTitle(session.title, numberOf(session)) })}
                          {...(renameNote === "" ? {} : { "aria-describedby": renameNoteId })}
                          {...(renameProblem === "" ? {} : { "aria-invalid": true })}
                          value={draft}
                          onChange={(event) => {
                            setRenameProblem("");
                            setDraft(withinSessionTitleLength(event.target.value));
                          }}
                          onBlur={() => void commitRename(session.id)}
                          onKeyDown={(event) => {
                            if (isImeComposing(event)) return;
                            if (event.key === "Enter") void commitRename(session.id);
                            if (event.key === "Escape") stopRename();
                          }}
                          // 欄は名前の行の高さ（18px）に収め、スマホの入力欄の 44px の下限（index.css）は外す。スマホの欄の字は
                          // 16px（iOS が入力のときに画面を拡大しない大きさ）なので、欄を 20px にして行の上の余白へ 2px はみ出させる。
                          // フォーカスの枠は内側に描き、すぐ下の2行目の字に掛けない。
                          className="sshc-focus-inset h-[18px] min-h-0! w-full rounded-sm border border-accent bg-card px-1 py-0 text-ui leading-4 text-ink mobile-layout:-mt-0.5 mobile-layout:h-5 mobile-layout:leading-[18px]"
                        />,
                        renameNote === "" ? null : (
                          <p id={renameNoteId} className={`text-2xs leading-[14px] ${renameProblem === "" ? "text-ink-faint" : "text-danger"}`}>{renameNote}</p>
                        ),
                      )}
                    </div>
                  ) : (
                    <button
                      type="button"
                      data-touch-dense
                      aria-label={numberedDisplayTitle(session)}
                      aria-describedby={statusId}
                      aria-current={isSelected ? "true" : undefined}
                      onClick={() => onSelect(session.id)}
                      // ダブルクリックは［…］→［名前を変更］と同じ欄を開く。1回目のクリックでセッションは選ばれている。
                      onDoubleClick={() => startRename(session)}
                      className={`${rowBodyLayout} text-left after:absolute after:inset-0 after:rounded-md ${rowCursor}`}
                    >
                      {rowBody(
                        <>
                          <SessionTitle session={session} tooltip={tooltips} textClassName={isSelected ? "font-medium text-ink" : "text-ink"} />
                          {splitGroup === undefined ? null : (
                            // Where this session sits in its split, drawn small; the name is for screen readers.
                            <span data-split-group-badge={splitGroup.number} title={t("splitView.groupName", { number: splitGroup.number })}
                              aria-label={t("splitView.groupName", { number: splitGroup.number })} className="inline-flex shrink-0 items-center">
                              <SplitLayoutMap root={splitGroup.view.root} highlight={session.id} className="h-3 w-4" />
                            </span>
                          )}
                        </>,
                      )}
                    </button>
                  )}
                  {/* On a PC-sized screen the name has the whole row, and the actions show only on the hovered (or
                      keyboard-reached) row, over the end of the name line. The phone layout keeps them in the row,
                      always shown. */}
                  {/* While the name is edited its field has the row: the actions would squeeze it on a phone and lie over it on a PC. */}
                  {renaming === session.id ? null : (
                    <SessionRowActions
                      session={session}
                      selected={isSelected}
                      menuOpen={menu?.id === session.id}
                      duplicateInRow={mouseDesktop}
                      canDuplicate={canDuplicate}
                      onToggleMenu={(trigger) => {
                        menuTriggerRef.current = trigger;
                        setMenu(menu?.id === session.id ? null : { id: session.id, point: null });
                      }}
                      onDuplicate={() => onDuplicate(session.id)}
                      onClose={(skipConfirmation) => onClose(session, skipConfirmation || shiftPressed)}
                    />
                  )}
                </div>
                {menu?.id === session.id ? (
                  <SessionRowMenu
                    session={session}
                    placement={menu.point === null ? { anchorRef: menuTriggerRef } : { point: menu.point }}
                    canDuplicate={canDuplicate}
                    onRename={() => startRename(session)}
                    onUnpinTitle={() => void onUnpinTitle(session.id)}
                    onDuplicate={() => onDuplicate(session.id)}
                    dragActions={mouseDesktop ? null : dragActionsOf(session, index)}
                    onClose={() => setMenu(null)}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
