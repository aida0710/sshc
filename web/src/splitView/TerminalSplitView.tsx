import type { ReactNode } from "react";
import type { TerminalSession } from "../api/terminalSessions";
import { useTranslate } from "../i18n/context";
import { shortcutsBlocked } from "../keyconfig/bindings";
import { SplitResizeHandle } from "../ui/SplitResizeHandle";
import { useSessionClosing } from "../terminal/sessionClosingContext";
import { sessionMotionAttributes } from "../terminal/sessionMotion";
import { SessionNumber } from "../terminal/SessionNumber";
import { useNumberedDisplayTitle } from "../terminal/sessionNumbersContext";
import { paneBorder, paneInset, splitViewInset } from "../terminal/terminalFrame";
import { useTouchTerminal } from "../terminal/touchMode";
import { sessionNameFont, terminalDisplayTitle } from "../terminal/terminalPresentation";
import { splitViewGeometry } from "./geometry";
import { maximumSplitViewPanes, type PaneEdge } from "./layout";
import { maximumSplitGroups } from "./splitGroups";
import { splitRoomRefusalKey } from "./splitRoomRefusal";
import type { HeaderDragHandlers, PaneRendering, SplitPaneControls } from "./paneControls";
import { useRetainedSessions } from "./retainedSessions";
import { usePaneDrag } from "./usePaneDrag";
import type { SplitViewController } from "./useSplitView";

const previewClass = {
  left: "inset-y-0 left-0 w-1/2",
  right: "inset-y-0 right-0 w-1/2",
  top: "inset-x-0 top-0 h-1/2",
  bottom: "inset-x-0 bottom-0 h-1/2",
};

export function TerminalSplitView({ splitView, sessions, retainedTerminals, renderTerminal, behind = false }: {
  splitView: SplitViewController;
  sessions: TerminalSession[];
  // retainedTerminals is how many terminals shown recently stay hidden behind the panes.
  retainedTerminals: number;
  renderTerminal: (session: TerminalSession, pane: PaneRendering) => ReactNode;
  // behind is whether these are the terminals of a run target kept behind the one shown (TerminalScreen). Its panes
  // keep their places, and are marked as kept like the terminals behind the panes: none of them is on the screen.
  behind?: boolean;
}) {
  const t = useTranslate();
  const { state, compact, dispatch, selectSession } = splitView;
  const { panes, dividers } = splitViewGeometry(state.root, splitView.area);
  const drag = usePaneDrag(splitView);
  const touchTerminal = useTouchTerminal();
  const sessionClosing = useSessionClosing();
  const numberedDisplayTitle = useNumberedDisplayTitle();
  const multiple = panes.length > 1;
  const singleVisible = compact || state.focusMode;
  const sessionById = new Map(sessions.map((session) => [session.id, session]));
  const retained = useRetainedSessions(panes.map((pane) => pane.sessionId), new Set(sessionById.keys()), retainedTerminals);
  const selected = state.activeSessionId;
  const pickedSession = drag.picked === null ? undefined : sessionById.get(drag.picked);
  // endHeaderDrag は、見出しをつかんだドラッグの終わりである。名前の文字は押してもフォーカスを取らず、離しても
  // クリックにならないので、見出しのクリックと同じく、キーボードをそのペインのターミナルへ渡す。
  // サイドバーへ落として分割表示から外したセッションは、ペインでなくなった時点で見出しのドラッグを持たないので、
  // ここへは来ない。外したセッションを選び直さず、残りのペインを出し続ける。
  function endHeaderDrag(sessionId: string) {
    drag.clear();
    selectSession(sessionId);
  }
  // dropHint は、edge の側（null なら入れ替え）に落としたときにどうなるかを言う。
  function dropHint(edge: PaneEdge | null): string {
    if (edge === null) return t("splitView.swap");
    if (drag.atLimit) return t("splitView.maxPanes", { count: maximumSplitViewPanes });
    if (drag.atGroupLimit) return t("splitView.maxGroups", { count: maximumSplitGroups });
    if (drag.lacksRoom) return t(splitRoomRefusalKey(edge));
    return t("splitView.drop");
  }
  // With no session the app shows Home in place of this section (useHomeWithoutSessions).
  if (panes.length === 0) return null;
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col" onKeyDownCapture={(event) => {
      if (shortcutsBlocked(event.nativeEvent)) return;
      if (event.key === "Escape" && !(event.target instanceof HTMLInputElement)) {
        drag.clear();
        if (state.focusMode) {
          event.preventDefault();
          event.stopPropagation();
          dispatch({ type: "focus-mode", enabled: false });
        }
      }
      if (!multiple || !event.ctrlKey || !event.altKey || event.shiftKey || event.metaKey) return;
      const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
      if (step === 0) return;
      event.preventDefault();
      event.stopPropagation();
      const index = panes.findIndex((pane) => pane.sessionId === selected);
      selectSession(panes[(index + step + panes.length) % panes.length]!.sessionId);
    }}>
      {compact && multiple ? (
        <nav aria-label={t("splitView.panes")} className="flex shrink-0 gap-1 overflow-x-auto border-b border-line bg-toolbar p-1">
          {panes.map(({ sessionId }) => {
            const session = sessionById.get(sessionId);
            return session === undefined ? null : (
              <button key={sessionId} type="button" aria-current={selected === sessionId ? "true" : undefined} className={`min-h-11 shrink-0 rounded-md px-3 text-sm ${selected === sessionId ? "bg-select-fill text-accent" : "text-ink-muted"}`} onClick={() => selectSession(sessionId)}>
                <span className={sessionNameFont(session)}>{terminalDisplayTitle(session)}</span><SessionNumber session={session} />
              </button>
            );
          })}
        </nav>
      ) : null}
      {/* The panes are placed absolutely, so the outer half of the 8px gap is this wrapper's padding. */}
      <div className={`flex min-h-0 min-w-0 flex-1 ${compact ? "" : splitViewInset}`}>
        {/* 後ろに残したリモートセッションの分割表示は、見えていないので広さを測らない。 */}
        <div className="relative min-h-0 min-w-0 flex-1" data-split-view ref={behind ? undefined : splitView.observeArea}>
          {/* ［ペインを移動］で選んだペインに印は付けないので、どのペインを選んだかはここで言う。ペインの上に重ねて出し、
              ペインとターミナルの大きさを変えない。ドラッグの間は、落とす先の表示がどうなるかを言うので出さない。 */}
          {pickedSession === undefined ? null : (
            <p role="status" className="pointer-events-none absolute inset-x-2 bottom-2 z-30 rounded-md bg-toolbar px-2 py-1 text-xs text-ink-muted">
              {t("splitView.swapHint", { title: numberedDisplayTitle(pickedSession) })}
            </p>
          )}
          {/* The kept sessions are drawn by the same code under the same parent and key as the panes, so a
              session moving between the two keeps its terminal rather than being built anew. */}
          {[...panes.map((pane) => ({ ...pane, kept: false })), ...retained.map((sessionId) => ({ sessionId, style: undefined, kept: true }))].map(({ sessionId, style, kept }) => {
            const session = sessionById.get(sessionId);
            if (session === undefined) return null;
            const active = !kept && selected === sessionId;
            const hidden = kept || (singleVisible && !active);
            const target = drag.target?.sessionId === sessionId ? drag.target : null;
            const splitPane: SplitPaneControls | undefined = multiple && !compact && !kept ? {
              moving: drag.picked === null ? null : drag.picked === sessionId ? "this" : "other",
              focusMode: state.focusMode,
              onMove: () => drag.pick(sessionId),
              onFocusMode: () => {
                // 集中表示の間は［…］に移動の取り消しが無く、選んだペインも見えないので、選ぶのをやめる。
                drag.clear();
                selectSession(sessionId);
                dispatch({ type: "focus-mode", enabled: !state.focusMode });
              },
              onRemove: () => splitView.removeFromSplit(sessionId),
            } : undefined;
            const headerDrag: HeaderDragHandlers | undefined = kept || compact || state.focusMode || touchTerminal ? undefined
              : { onDragStart: (event) => drag.begin(event, sessionId), onDragEnd: () => endHeaderDrag(sessionId) };
            return (
              <div key={sessionId} data-split-view-pane={kept || behind ? undefined : sessionId} data-split-view-kept={kept || behind ? sessionId : undefined}
                data-pane-active={active} hidden={hidden}
                style={singleVisible || kept ? { inset: 0 } : style}
                className={`absolute min-h-0 min-w-0 flex-col ${compact ? "" : paneInset} ${hidden ? "hidden" : "flex"}`}
                onPointerDown={() => selectSession(sessionId, false)}
                onFocusCapture={() => selectSession(sessionId, false)}
                onClick={(event) => {
                  // A click on the header's title leaves the keyboard on the page body, so the pane would look
                  // chosen while typing goes nowhere. A click that put the focus in the pane (the terminal, a
                  // button) needs nothing, nor does one in a dialog the pane opened elsewhere on the page.
                  // A touch screen keeps its keyboard closed until the terminal itself is tapped.
                  const pane = event.currentTarget;
                  if (compact || touchTerminal) return;
                  if (!pane.contains(event.target as Node) || pane.contains(document.activeElement)) return;
                  // 文字を選んだクリック（ドラッグ、ダブルクリック）では、フォーカスを動かさない。ターミナルへ移すと、
                  // チャットで選んだ範囲が消える。
                  if (!(window.getSelection()?.isCollapsed ?? true)) return;
                  selectSession(sessionId);
                }}
                onDragEnter={(event) => drag.dragOver(event, sessionId)}
                onDragOver={(event) => drag.dragOver(event, sessionId)}
                onDragLeave={drag.leave}
                onDrop={(event) => drag.drop(event, sessionId)}>
                <div data-split-view-board {...(kept || behind ? {} : sessionMotionAttributes(sessionId, sessionClosing?.motionOf(sessionId)))}
                  className={`sshc-session-pane relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden ${compact ? "" : `rounded-lg ${paneBorder} shadow-pane ${multiple && active ? "border-accent/45" : "border-line"}`}`}>
                  {renderTerminal(session, { splitPane, headerDrag, inPane: !hidden })}
                  {target === null || compact ? null : (
                    <div data-pane-drop-preview={target.edge ?? "swap"} className={`pointer-events-none absolute z-20 grid place-items-center border-2 border-accent bg-accent/20 ${target.edge === null ? "inset-0" : previewClass[target.edge]}`}>
                      <span className="rounded-md bg-card px-2 py-1 text-xs text-ink" role="status">{dropHint(target.edge)}</span>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
          {singleVisible ? null : dividers.map(({ path, style, direction, ratio, minimum }) => (
            <div key={path.join("/")} className="pointer-events-none absolute" style={style}>
              <SplitResizeHandle direction={direction} ratio={ratio} minimum={minimum} label={t("splitView.resize")} look="gap"
                style={direction === "horizontal" ? { position: "absolute", pointerEvents: "auto", left: `${ratio}%`, top: 0, height: "100%", transform: "translateX(-50%)" } : { position: "absolute", pointerEvents: "auto", top: `${ratio}%`, left: 0, width: "100%", transform: "translateY(-50%)" }}
                onRatioChange={(next) => dispatch({ type: "resize", path, ratio: next })} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
