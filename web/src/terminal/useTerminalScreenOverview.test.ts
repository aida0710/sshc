import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import { activityRowKey } from "./sessionActivity";
import { useTerminalScreenOverview } from "./useTerminalScreenOverview";

function session(id: string): TerminalSession {
  return { id, kind: "ssh", workspaceId: "default", alias: id, title: id, startedAt: "2026-12-08T09:00:00Z", state: "connected", problem: "" };
}

const screen = { cols: 20, rows: [[{ text: "$", bold: false, dim: false }]] };

describe("useTerminalScreenOverview", () => {
  it("どのエンジンの一覧からも消えたセッションの最後の画面を捨て、残っているものは持ち続ける", () => {
    const r100 = session("r100");
    const mirage = session("mirage");
    const listedWith = (sessions: TerminalSession[]) => [{ runTarget: null, sessions }, { runTarget: "pelican", sessions: [r100] }];
    const { result, rerender } = renderHook((props: { listed: ReturnType<typeof listedWith> }) => useTerminalScreenOverview({
      runTarget: null, visible: true, session: r100, listed: props.listed, entries: [], onShowSession: vi.fn(),
    }), { initialProps: { listed: listedWith([r100, mirage]) } });
    const { previews } = result.current;
    for (const key of [activityRowKey({ runTarget: null, session: r100 }), activityRowKey({ runTarget: null, session: mirage }), activityRowKey({ runTarget: "pelican", session: r100 })]) {
      previews.register(key, () => screen)();
    }

    rerender({ listed: listedWith([r100]) });

    expect(previews.read(activityRowKey({ runTarget: null, session: mirage }))).toBeNull();
    expect(previews.read(activityRowKey({ runTarget: null, session: r100 }))).toEqual(screen);
    expect(previews.read(activityRowKey({ runTarget: "pelican", session: r100 }))).toEqual(screen);
  });
});
