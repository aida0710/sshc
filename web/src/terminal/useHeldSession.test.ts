import { act, fireEvent, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { holdSession, useHeldSession } from "./useHeldSession";

describe("useHeldSession", () => {
  afterEach(() => act(() => holdSession(null)));

  it("tells every reader which session is held and whether it was taken from a split", () => {
    const sidebar = renderHook(() => useHeldSession());
    const panes = renderHook(() => useHeldSession());

    act(() => holdSession({ sessionId: "pelican", fromSplit: true }));

    expect(sidebar.result.current).toEqual({ sessionId: "pelican", fromSplit: true });
    expect(panes.result.current).toEqual({ sessionId: "pelican", fromSplit: true });
  });

  it("holds nothing once the drag ends, wherever it ends", () => {
    const { result } = renderHook(() => useHeldSession());
    act(() => holdSession({ sessionId: "pelican", fromSplit: false }));

    fireEvent.dragEnd(document.body);

    expect(result.current).toBeNull();
  });

  it("holds nothing once the session is dropped", () => {
    const { result } = renderHook(() => useHeldSession());
    act(() => holdSession({ sessionId: "pelican", fromSplit: false }));

    fireEvent.drop(document.body);

    expect(result.current).toBeNull();
  });
});
