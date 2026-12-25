import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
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

describe("useOfflineCover", () => {
  it("つながり直したことは、知らせが消えるまで言い続ける", () => {
    const { result, rerender } = shownFor(connecting);
    rerender({ session: connected, link: { phase: "live", inputMayBeLost: true } });
    expect(result.current).toMatchObject({ cover: null, restored: true, inputMayBeLost: true });
    act(() => result.current.dismissRestored());
    expect(result.current).toMatchObject({ cover: null, restored: false, inputMayBeLost: false });
  });

  it("一度伝えた入力のことは、そのあと SSH の接続だけが切れてつながり直したときに、また言わない", () => {
    const { result, rerender } = shownFor(connecting);
    const link: StreamLink = { phase: "live", inputMayBeLost: true };
    rerender({ session: connected, link });
    act(() => result.current.dismissRestored());
    rerender({ session: reconnecting, link });
    rerender({ session: connected, link });
    expect(result.current).toMatchObject({ cover: null, restored: true, inputMayBeLost: false });
  });

  it("リンクより遅れて SSH の接続がつながり直したときも、届いていない可能性のある入力のことを伝える", () => {
    const { result, rerender } = shownFor(connecting);
    const link: StreamLink = { phase: "live", inputMayBeLost: true };
    rerender({ session: reconnecting, link });
    rerender({ session: connected, link });
    expect(result.current).toMatchObject({ cover: null, restored: true, inputMayBeLost: true });
  });
});
