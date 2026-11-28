import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { TerminalSession } from "../../api/terminalSessions";
import { sessionDragMimeType } from "../sessionDrag";
import { holdSession, useHeldSession } from "../useHeldSession";
import { TerminalSplitView } from "./TerminalSplitView";
import { useSplitView, type SplitViewController } from "./useSplitView";

const paneDragMimeType = "application/x-sshc-split-view-pane";

const sessions: TerminalSession[] = ["pelican", "dunlin"].map((id) => ({
  id, title: id, kind: "shell", workspaceId: "default", state: "connected", problem: "", startedAt: "2026-11-29T00:00:00Z",
}));

let splitView: SplitViewController;

// The terminals are drawn as their header's name only, which is what a pane is dragged by.
function Panes() {
  splitView = useSplitView({ sessions, runTarget: null });
  return (
    <TerminalSplitView splitView={splitView} sessions={sessions} retainedTerminals={0}
      renderTerminal={(session, pane) => (
        <p draggable={pane.headerDrag !== undefined} onDragStart={pane.headerDrag?.onDragStart} onDragEnd={pane.headerDrag?.onDragEnd}>{session.title}</p>
      )} />
  );
}

// renderPanes shows pelican alone, or pelican and dunlin side by side.
function renderPanes({ split }: { split: boolean }) {
  render(<Panes />);
  act(() => splitView.selectSession("pelican"));
  if (split) act(() => splitView.split({ sourceSessionId: "dunlin", targetSessionId: "pelican", edge: "right" }));
}

// jsdom has no DataTransfer; this one carries what a drag sets between events.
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

function pane(sessionId: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[data-split-view-pane="${sessionId}"]`);
  if (element === null) throw new Error(`no pane for ${sessionId}`);
  return element;
}

describe("dragging a terminal by its header", () => {
  afterEach(() => act(() => holdSession(null)));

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

  it("offers no place to drop on the pane whose own header is dragged", () => {
    renderPanes({ split: false });
    const dataTransfer = dragData();
    fireEvent.dragStart(screen.getByText("pelican"), { dataTransfer });

    expect(fireEvent.dragOver(pane("pelican"), { dataTransfer })).toBe(true);
    expect(document.querySelector("[data-pane-drop-preview]")).toBeNull();
  });

  it("lets go of the session when the drag ends", () => {
    renderPanes({ split: true });
    const held = renderHook(() => useHeldSession());
    fireEvent.dragStart(screen.getByText("pelican"), { dataTransfer: dragData() });
    fireEvent.dragEnd(screen.getByText("pelican"));

    expect(held.result.current).toBeNull();
  });
});
