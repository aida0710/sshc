import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sessionDragMimeType } from "../sessionDrag";
import { holdSession } from "../useHeldSession";
import type { SplitGroup } from "./splitGroups";
import { useSplitReleaseDrop } from "./useSplitReleaseDrop";

const split: SplitGroup = {
  number: 1,
  view: {
    root: { direction: "horizontal", ratio: 50, first: { sessionId: "pelican" }, second: { sessionId: "dunlin" } },
    activeSessionId: "pelican",
    focusMode: false,
    focusRevision: 0,
  },
};

// A sidebar with the Split views list and one workspace row, which takes drops of its own as the real rows do.
function Sidebar({ removeFromSplit, onRowDrop }: { removeFromSplit: (sessionId: string) => void; onRowDrop: () => void }) {
  const release = useSplitReleaseDrop({ groupBySession: new Map([["pelican", split], ["dunlin", split]]), removeFromSplit });
  return (
    <nav aria-label="Sidebar" data-accepts={release.accepts} data-over={release.over} {...release.dropProps}>
      <div data-split-groups><span>Split 1</span></div>
      <button type="button" onDrop={(event) => {
        event.stopPropagation();
        onRowDrop();
      }}>Workspace</button>
    </nav>
  );
}

function renderSidebar() {
  const props = { removeFromSplit: vi.fn(), onRowDrop: vi.fn() };
  render(<Sidebar {...props} />);
  return { ...props, sidebar: screen.getByRole("navigation", { name: "Sidebar" }) };
}

// jsdom has no DataTransfer; a drag over the sidebar only needs to say that it carries a session.
const sessionDrag = () => ({ dataTransfer: { types: [sessionDragMimeType], dropEffect: "" } });

describe("useSplitReleaseDrop", () => {
  afterEach(() => act(() => holdSession(null)));

  it("takes a session held from its split out of the split when it is dropped on the sidebar", () => {
    const { sidebar, removeFromSplit } = renderSidebar();
    act(() => holdSession({ sessionId: "pelican", fromSplit: true }));

    expect(fireEvent.dragOver(sidebar, sessionDrag())).toBe(false);
    expect(sidebar).toHaveAttribute("data-over", "true");
    fireEvent.drop(sidebar, sessionDrag());

    expect(removeFromSplit).toHaveBeenCalledExactlyOnceWith("pelican");
    expect(sidebar).toHaveAttribute("data-over", "false");
  });

  it("lets the row under the pointer take the drop as well, so the session can move to that workspace", () => {
    const { removeFromSplit, onRowDrop } = renderSidebar();
    act(() => holdSession({ sessionId: "pelican", fromSplit: true }));

    fireEvent.drop(screen.getByRole("button", { name: "Workspace" }), sessionDrag());

    expect(removeFromSplit).toHaveBeenCalledExactlyOnceWith("pelican");
    expect(onRowDrop).toHaveBeenCalledOnce();
  });

  it("leaves a session dragged by its row in the workspaces in its split", () => {
    const { sidebar, removeFromSplit } = renderSidebar();
    act(() => holdSession({ sessionId: "pelican", fromSplit: false }));

    expect(sidebar).toHaveAttribute("data-accepts", "false");
    expect(fireEvent.dragOver(sidebar, sessionDrag())).toBe(true);
    fireEvent.drop(sidebar, sessionDrag());

    expect(removeFromSplit).not.toHaveBeenCalled();
  });

  it("takes nothing for a session that is in no split", () => {
    const { sidebar, removeFromSplit } = renderSidebar();
    act(() => holdSession({ sessionId: "mirage", fromSplit: true }));

    expect(sidebar).toHaveAttribute("data-accepts", "false");
    fireEvent.drop(sidebar, sessionDrag());

    expect(removeFromSplit).not.toHaveBeenCalled();
  });

  it("changes nothing when the session is put back on the Split views list", () => {
    const { sidebar, removeFromSplit } = renderSidebar();
    act(() => holdSession({ sessionId: "pelican", fromSplit: true }));
    const list = screen.getByText("Split 1");

    expect(sidebar).toHaveAttribute("data-accepts", "true");
    expect(fireEvent.dragOver(list, sessionDrag())).toBe(true);
    expect(sidebar).toHaveAttribute("data-over", "false");
    fireEvent.drop(list, sessionDrag());

    expect(removeFromSplit).not.toHaveBeenCalled();
  });

  it("stops marking the sidebar once the pointer leaves it or the drag ends", () => {
    const { sidebar } = renderSidebar();
    act(() => holdSession({ sessionId: "pelican", fromSplit: true }));

    fireEvent.dragOver(sidebar, sessionDrag());
    fireEvent.dragLeave(sidebar, { relatedTarget: document.body });
    expect(sidebar).toHaveAttribute("data-over", "false");

    fireEvent.dragOver(sidebar, sessionDrag());
    fireEvent.dragEnd(document.body);
    expect(sidebar).toHaveAttribute("data-accepts", "false");
    expect(sidebar).toHaveAttribute("data-over", "false");
  });
});
