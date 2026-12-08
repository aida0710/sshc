import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ClosedSessionToast, closedSessionToastMs } from "./ClosedSessionToast";

afterEach(() => vi.useRealTimers());

describe("the notice of a closed session", () => {
  it("names the session and undoes the close", () => {
    const onUndo = vi.fn();
    render(<ClosedSessionToast closed={{ id: "a1", title: "pelican", undoUntil: Date.now() + 30_000 }} onUndo={onUndo} onDismiss={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Undo" }).closest("[data-closed-session-toast]")).toHaveTextContent("Closed pelican");
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(onUndo).toHaveBeenCalledWith("a1");
  });

  it("shortens only a long name, so the words saying it was closed stay in view", () => {
    const title = "customer-acme-corporation-production-kubernetes-node-pool-a-0001";
    render(<ClosedSessionToast closed={{ id: "a1", title, undoUntil: Date.now() + 30_000 }} onUndo={vi.fn()} onDismiss={vi.fn()} />);
    const name = screen.getByText(title);
    expect(name).toHaveClass("truncate");
    expect(screen.getByText("Closed")).not.toHaveClass("truncate");
  });

  it("goes away after a while, or sooner when the undo time ends first", () => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();
    const { rerender } = render(<ClosedSessionToast closed={{ id: "a1", title: "pelican", undoUntil: Date.now() + 60_000 }} onUndo={vi.fn()} onDismiss={onDismiss} />);
    act(() => { vi.advanceTimersByTime(closedSessionToastMs - 1); });
    expect(onDismiss).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(onDismiss).toHaveBeenCalledTimes(1);

    rerender(<ClosedSessionToast closed={{ id: "a2", title: "mirage", undoUntil: Date.now() + 3_000 }} onUndo={vi.fn()} onDismiss={onDismiss} />);
    act(() => { vi.advanceTimersByTime(3_000); });
    expect(onDismiss).toHaveBeenCalledTimes(2);
  });

  it("stays while the pointer rests on it", () => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();
    render(<ClosedSessionToast closed={{ id: "a1", title: "pelican", undoUntil: Date.now() + 60_000 }} onUndo={vi.fn()} onDismiss={onDismiss} />);
    fireEvent.pointerEnter(screen.getByRole("button", { name: "Undo" }).closest("[data-closed-session-toast]")!);
    act(() => { vi.advanceTimersByTime(closedSessionToastMs * 2); });
    expect(onDismiss).not.toHaveBeenCalled();
  });
});
