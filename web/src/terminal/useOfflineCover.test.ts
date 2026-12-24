import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import type { StreamLink } from "./streamLink";
import { useOfflineCover } from "./useOfflineCover";

const connected: TerminalSession = {
  id: "a", kind: "ssh", alias: "pelican", workspaceId: "default", title: "pelican", startedAt: "2026-08-14T09:00:00Z", state: "connected", problem: "",
};
const reconnecting: TerminalSession = { ...connected, state: "reconnecting" };
const connecting: StreamLink = { phase: "connecting", attempt: 2 };

function shownFor(link: StreamLink) {
  return renderHook(({ session, link }: { session: TerminalSession; link: StreamLink }) => useOfflineCover(session, link), {
    initialProps: { session: connected, link },
  });
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("useOfflineCover", () => {
  it("届いていない可能性のある入力のことは、読めるだけ長く出して消す", () => {
    const { result, rerender } = shownFor(connecting);
    rerender({ session: connected, link: { phase: "live", inputMayBeLost: true } });
    act(() => { vi.advanceTimersByTime(3_000); });
    expect(result.current).toEqual({ cover: null, restored: true, inputMayBeLost: true });
    act(() => { vi.advanceTimersByTime(3_000); });
    expect(result.current).toEqual({ cover: null, restored: false, inputMayBeLost: false });
  });

  it("一度伝えた入力のことは、そのあと SSH の接続だけが切れてつながり直したときに、また言わない", () => {
    const { result, rerender } = shownFor(connecting);
    const link: StreamLink = { phase: "live", inputMayBeLost: true };
    rerender({ session: connected, link });
    act(() => { vi.advanceTimersByTime(10_000); });
    rerender({ session: reconnecting, link });
    rerender({ session: connected, link });
    expect(result.current).toEqual({ cover: null, restored: true, inputMayBeLost: false });
  });

  it("リンクより遅れて SSH の接続がつながり直したときも、届いていない可能性のある入力のことを伝える", () => {
    const { result, rerender } = shownFor(connecting);
    const link: StreamLink = { phase: "live", inputMayBeLost: true };
    rerender({ session: reconnecting, link });
    rerender({ session: connected, link });
    expect(result.current).toEqual({ cover: null, restored: true, inputMayBeLost: true });
  });
});
