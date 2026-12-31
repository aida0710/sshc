import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useHomeWithoutSessions } from "./useHomeWithoutSessions";

type Options = Parameters<typeof useHomeWithoutSessions>[0];
const answered: Options["terminalSessions"] = { loaded: true, opening: false, remoteRefusal: null };

function shownHome({ terminalFace = true, hasSessionToShow = false, terminalSessions = answered }: Partial<Options>) {
  const showHome = vi.fn();
  renderHook(() => useHomeWithoutSessions({ terminalFace, hasSessionToShow, terminalSessions, showHome }));
  return showHome.mock.calls.length > 0;
}

describe("useHomeWithoutSessions", () => {
  it("shows Home when the terminal is shown and there is no session to show", () => {
    expect(shownHome({})).toBe(true);
  });

  it("leaves another section alone", () => {
    expect(shownHome({ terminalFace: false })).toBe(false);
  });

  it("leaves the terminal on the screen while it has a session, waits for the engine, opens a session, or is refused", () => {
    expect(shownHome({ hasSessionToShow: true })).toBe(false);
    expect(shownHome({ terminalSessions: { ...answered, loaded: false } })).toBe(false);
    expect(shownHome({ terminalSessions: { ...answered, opening: true } })).toBe(false);
    expect(shownHome({ terminalSessions: { ...answered, remoteRefusal: { code: "vault_locked" } as never } })).toBe(false);
  });

  it("shows Home once the last session is closed", () => {
    const showHome = vi.fn();
    const { rerender } = renderHook(
      ({ hasSessionToShow }) => useHomeWithoutSessions({ terminalFace: true, hasSessionToShow, terminalSessions: answered, showHome }),
      { initialProps: { hasSessionToShow: true } },
    );
    expect(showHome).not.toHaveBeenCalled();
    rerender({ hasSessionToShow: false });
    expect(showHome).toHaveBeenCalledOnce();
  });
});
