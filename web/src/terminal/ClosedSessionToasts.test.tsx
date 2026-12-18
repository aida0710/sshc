import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ClosedSession } from "./closedSessions";
import { ClosedSessionToasts } from "./ClosedSessionToasts";

// one は、1つ閉じたときの知らせである。
function one(session: ClosedSession) {
  return { id: session.id, sessions: [session] };
}

afterEach(() => vi.useRealTimers());

describe("the notice of a closed session", () => {
  it("names the session and undoes the close", () => {
    const onUndo = vi.fn();
    render(<ClosedSessionToasts notices={[one({ id: "a1", title: "pelican", undoUntil: Date.now() + 30_000 })]} onUndo={onUndo} onDismiss={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Undo" }).closest("[data-closed-session-toast]")).toHaveTextContent("Closed pelican");
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(onUndo).toHaveBeenCalledWith("a1");
  });

  it("shortens only a long name, so the words saying it was closed stay in view", () => {
    const title = "customer-acme-corporation-production-kubernetes-node-pool-a-0001";
    render(<ClosedSessionToasts notices={[one({ id: "a1", title, undoUntil: Date.now() + 30_000 })]} onUndo={vi.fn()} onDismiss={vi.fn()} />);
    const name = screen.getByText(title);
    expect(name).toHaveClass("truncate");
    expect(screen.getByText("Closed")).not.toHaveClass("truncate");
  });

  it("stays as long as the engine keeps the session to undo, and goes away then", () => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();
    const { rerender } = render(<ClosedSessionToasts notices={[one({ id: "a1", title: "pelican", undoUntil: Date.now() + 60_000 })]} onUndo={vi.fn()} onDismiss={onDismiss} />);
    act(() => { vi.advanceTimersByTime(60_000 - 1); });
    expect(onDismiss).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenLastCalledWith("a1");

    rerender(<ClosedSessionToasts notices={[one({ id: "a2", title: "mirage", undoUntil: Date.now() + 3_000 })]} onUndo={vi.fn()} onDismiss={onDismiss} />);
    act(() => { vi.advanceTimersByTime(3_000); });
    expect(onDismiss).toHaveBeenCalledTimes(2);
  });

  it("says how many sessions were closed together, and goes away when the first of them can no longer come back", () => {
    vi.useFakeTimers();
    const onUndo = vi.fn();
    const onDismiss = vi.fn();
    const sessions = [
      { id: "a1", title: "pelican", undoUntil: Date.now() + 30_000 },
      { id: "a2", title: "mirage", undoUntil: Date.now() + 10_000 },
    ];
    render(<ClosedSessionToasts notices={[{ id: "all-1", sessions }]} onUndo={onUndo} onDismiss={onDismiss} />);
    expect(screen.getByRole("button", { name: "Undo" }).closest("[data-closed-session-toast]")).toHaveTextContent("Closed 2 sessions");
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(onUndo).toHaveBeenCalledWith("all-1");
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(onDismiss).toHaveBeenCalledWith("all-1");
  });

  it("keeps a notice for each session closed in a row, so the earlier one can still be undone", () => {
    const onUndo = vi.fn();
    render(
      <ClosedSessionToasts
        notices={[one({ id: "a1", title: "pelican", undoUntil: Date.now() + 30_000 }), one({ id: "a2", title: "mirage", undoUntil: Date.now() + 30_000 })]}
        onUndo={onUndo}
        onDismiss={vi.fn()}
      />,
    );
    const undoButtons = screen.getAllByRole("button", { name: "Undo" });
    expect(undoButtons).toHaveLength(2);
    expect(undoButtons[0]!.closest("[data-closed-session-toast]")).toHaveTextContent("Closed pelican");
    fireEvent.click(undoButtons[0]!);
    expect(onUndo).toHaveBeenCalledWith("a1");
  });

  it("stays while the pointer rests on it", () => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();
    render(<ClosedSessionToasts notices={[one({ id: "a1", title: "pelican", undoUntil: Date.now() + 60_000 })]} onUndo={vi.fn()} onDismiss={onDismiss} />);
    fireEvent.pointerEnter(screen.getByRole("button", { name: "Undo" }).closest("[data-closed-session-toast]")!);
    act(() => { vi.advanceTimersByTime(120_000); });
    expect(onDismiss).not.toHaveBeenCalled();
  });
});
