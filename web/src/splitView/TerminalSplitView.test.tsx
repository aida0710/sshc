import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import { mobileViewportQuery } from "../ui/useMediaQuery";
import { paneDragMimeType, sessionDragMimeType } from "../terminal/sessionDrag";
import { touchFirstQuery } from "../terminal/touchMode";
import { holdSession, useHeldSession } from "../terminal/useHeldSession";
import { TerminalSplitView } from "./TerminalSplitView";
import { useSplitView, type SplitViewController } from "./useSplitView";

const sessions: TerminalSession[] = ["pelican", "dunlin"].map((id) => ({
  id, title: id, kind: "shell", workspaceId: "default", state: "connected", problem: "", startedAt: "2026-11-29T00:00:00Z",
}));

let splitView: SplitViewController;

// ターミナルは、ペインをつかむ場所である見出しの名前だけで描く。
function Panes() {
  splitView = useSplitView({ sessions, runTarget: null });
  return (
    <TerminalSplitView splitView={splitView} sessions={sessions} retainedTerminals={0}
      renderTerminal={(session, pane) => (
        <p draggable={pane.headerDrag !== undefined} onDragStart={pane.headerDrag?.onDragStart} onDragEnd={pane.headerDrag?.onDragEnd}>{session.title}</p>
      )} />
  );
}

// renderPanes は、pelican だけを出すか、pelican と dunlin を左右に並べて出す。
function renderPanes({ split }: { split: boolean }) {
  render(<Panes />);
  act(() => splitView.selectSession("pelican"));
  if (split) act(() => splitView.split({ sourceSessionId: "dunlin", targetSessionId: "pelican", edge: "right" }));
}

// jsdom には DataTransfer が無い。ドラッグが載せたものを、イベントの間で運ぶ。
function dragData() {
  const values = new Map<string, string>();
  return {
    get types() { return [...values.keys()]; },
    setData: (type: string, value: string) => { values.set(type, value); },
    getData: (type: string) => values.get(type) ?? "",
    effectAllowed: "",
    dropEffect: "",
  };
}

// showScreenMatching は、ブラウザに、query に当てはまる画面だと答えさせる。
function showScreenMatching(matching: string) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === matching, media: query, addEventListener: () => {}, removeEventListener: () => {},
  }));
}

function pane(sessionId: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[data-split-view-pane="${sessionId}"]`);
  if (element === null) throw new Error(`no pane for ${sessionId}`);
  return element;
}

describe("dragging a terminal by its header", () => {
  afterEach(() => {
    act(() => holdSession(null));
    vi.unstubAllGlobals();
  });

  it("carries a split pane as a session for the sidebar and as a pane for the other panes, held as taken from the split", () => {
    renderPanes({ split: true });
    const held = renderHook(() => useHeldSession());
    const dataTransfer = dragData();
    fireEvent.dragStart(screen.getByText("pelican"), { dataTransfer });

    expect(dataTransfer.getData(sessionDragMimeType)).toBe("pelican");
    expect(dataTransfer.getData(paneDragMimeType)).toBe("pelican");
    expect(held.result.current).toEqual({ sessionId: "pelican", fromSplit: true });
  });

  it("lets a terminal shown alone be dragged too, carrying its session only", () => {
    renderPanes({ split: false });
    const held = renderHook(() => useHeldSession());
    const dataTransfer = dragData();
    expect(screen.getByText("pelican")).toHaveAttribute("draggable", "true");
    fireEvent.dragStart(screen.getByText("pelican"), { dataTransfer });

    expect(dataTransfer.types).toEqual([sessionDragMimeType]);
    expect(held.result.current).toEqual({ sessionId: "pelican", fromSplit: false });
  });

  it("offers the other pane as a place to drop, and not the pane whose own header is dragged", () => {
    renderPanes({ split: true });
    const dataTransfer = dragData();
    fireEvent.dragStart(screen.getByText("pelican"), { dataTransfer });

    expect(fireEvent.dragOver(pane("pelican"), { dataTransfer })).toBe(true);
    expect(document.querySelector("[data-pane-drop-preview]")).toBeNull();
    expect(fireEvent.dragOver(pane("dunlin"), { dataTransfer })).toBe(false);
    expect(pane("dunlin").querySelector("[data-pane-drop-preview]")).not.toBeNull();
  });

  it("changes nothing when a terminal shown alone is dropped on itself", () => {
    renderPanes({ split: false });
    const dataTransfer = dragData();
    fireEvent.dragStart(screen.getByText("pelican"), { dataTransfer });

    expect(fireEvent.dragOver(pane("pelican"), { dataTransfer })).toBe(true);
    expect(document.querySelector("[data-pane-drop-preview]")).toBeNull();
    fireEvent.drop(pane("pelican"), { dataTransfer });

    expect(document.querySelectorAll("[data-split-view-pane]")).toHaveLength(1);
    expect(splitView.groups).toHaveLength(0);
  });

  it("leaves the header's name to be selected, not dragged, at a phone's width", () => {
    showScreenMatching(mobileViewportQuery);
    renderPanes({ split: false });

    expect(screen.getByText("pelican")).toHaveAttribute("draggable", "false");
  });

  it("leaves the header's name to be selected, not dragged, while terminals are used by touch", () => {
    showScreenMatching(touchFirstQuery);
    renderPanes({ split: false });

    expect(screen.getByText("pelican")).toHaveAttribute("draggable", "false");
  });

  it("lets go of the session when the drag ends", () => {
    renderPanes({ split: true });
    const held = renderHook(() => useHeldSession());
    fireEvent.dragStart(screen.getByText("pelican"), { dataTransfer: dragData() });
    fireEvent.dragEnd(screen.getByText("pelican"));

    expect(held.result.current).toBeNull();
  });
});
