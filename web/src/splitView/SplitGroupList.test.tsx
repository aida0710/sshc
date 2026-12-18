import { act, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import { sessionDragMimeType } from "../terminal/sessionDrag";
import { holdSession, useHeldSession } from "../terminal/useHeldSession";
import { resetDesktopOptimizationForTests, turnDesktopOptimizationOff } from "../testing/desktopOptimization";
import type { SplitGroup } from "./splitGroups";
import { SplitGroupList } from "./SplitGroupList";

const session = (id: string, extra: Partial<TerminalSession> = {}): TerminalSession => ({
  id, kind: "shell", workspaceId: "default", title: id, startedAt: "2026-10-26T00:00:00Z", state: "connected", problem: "", ...extra,
});

// 分割 1: 左に fix、右を上下に log と build。
const group: SplitGroup = {
  number: 1,
  view: {
    root: {
      direction: "horizontal", ratio: 50,
      first: { sessionId: "fix" },
      second: { direction: "vertical", ratio: 50, first: { sessionId: "log" }, second: { sessionId: "build" } },
    },
    activeSessionId: "fix",
    focusMode: false,
    focusRevision: 0,
  },
};

const sessions = [
  session("fix", { title: "sshc の改修" }),
  session("log", { title: "ログ確認" }),
  session("build", { kind: "ssh", alias: "build-01", title: "ビルド", state: "reconnecting", reconnect: { attempt: 2, limit: 5, retryAt: "2026-10-26T00:00:05Z", problem: "" } }),
];

function renderList({ selected = 1 }: { selected?: number | null } = {}) {
  const props = { onSelect: vi.fn(), onSelectSession: vi.fn(), onDissolve: vi.fn() };
  render(<SplitGroupList groups={[group]} sessions={sessions} selected={selected} unreadBySession={new Set(["log"])} {...props} />);
  return props;
}

describe("SplitGroupList", () => {
  afterEach(() => act(() => holdSession(null)));
  afterEach(resetDesktopOptimizationForTests);

  it("holds a member's session as taken from the split while its row is dragged, and lets go when the drag ends", () => {
    renderList();
    const held = renderHook(() => useHeldSession());
    const row = screen.getByRole("button", { name: "ログ確認 in Split 1" }).closest("li")!;
    const carried = new Map<string, string>();
    fireEvent.dragStart(row, { dataTransfer: { setData: (type: string, value: string) => carried.set(type, value), effectAllowed: "" } });

    expect(carried.get(sessionDragMimeType)).toBe("log");
    expect(held.result.current).toEqual({ sessionId: "log", fromSplit: true });

    fireEvent.dragEnd(row);
    expect(held.result.current).toBeNull();
  });

  it("lists the sessions a split holds under it, with where each connects", () => {
    renderList();

    const members = screen.getByRole("list", { name: "Sessions in Split 1" });
    const rows = within(members).getAllByRole("button");
    expect(rows.map((row) => row.getAttribute("aria-label"))).toEqual(["sshc の改修 in Split 1", "ログ確認 in Split 1", "ビルド in Split 1"]);
    expect(rows[0]).toHaveTextContent("localhost");
    expect(rows[2]).toHaveTextContent("reconnecting 2/5");
  });

  it("draws a member's program progress as a ring, and says it after where the member connects", () => {
    const reporting = [{ ...sessions[0]!, programProgress: { state: "normal" as const, percent: 40 } }, ...sessions.slice(1)];
    render(<SplitGroupList groups={[group]} sessions={reporting} selected={1} unreadBySession={new Set()}
      onSelect={vi.fn()} onSelectSession={vi.fn()} onDissolve={vi.fn()} />);

    const row = screen.getByRole("button", { name: "sshc の改修 in Split 1" });
    expect(row.querySelector("[data-program-progress]")).toHaveAttribute("data-program-progress", "normal");
    expect(row).toHaveAccessibleDescription("localhost Program progress 40%");
    expect(screen.getByRole("button", { name: "ログ確認 in Split 1" })).toHaveAccessibleDescription("localhost");
  });

  it("shows only the number of sessions next to the group's name", () => {
    renderList();

    const groupButton = screen.getByRole("button", { name: "Split 1" });
    expect(groupButton).toHaveTextContent(/Split 1\s*3$/);
  });

  it("draws the arrangement of the split as a small map", () => {
    renderList();

    const map = screen.getByRole("button", { name: "Split 1" }).querySelector("[data-split-layout-map]");
    expect(map?.children).toHaveLength(3);
  });

  it("marks the session typing goes to while its split is shown", () => {
    renderList();

    const members = within(screen.getByRole("list", { name: "Sessions in Split 1" })).getAllByRole("button");
    expect(members.map((row) => row.getAttribute("aria-current"))).toEqual(["true", null, null]);
  });

  it("marks no session while another split or a single session is shown", () => {
    renderList({ selected: null });

    const members = within(screen.getByRole("list", { name: "Sessions in Split 1" })).getAllByRole("button");
    expect(members.every((row) => !row.hasAttribute("aria-current"))).toBe(true);
  });

  it("opens a session of the split, and the split itself, from the rows", async () => {
    const props = renderList();

    await userEvent.click(screen.getByRole("button", { name: "ログ確認 in Split 1" }));
    await userEvent.click(screen.getByRole("button", { name: "Split 1" }));

    expect(props.onSelectSession).toHaveBeenCalledWith("log");
    expect(props.onSelect).toHaveBeenCalledWith(1);
  });

  it("PCでは行の［…］の代わりに［解除］のボタンを出し、押すと分割を解除する", async () => {
    const props = renderList();

    expect(screen.queryByRole("button", { name: "Actions for Split 1" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Dissolve Split 1" }));

    expect(props.onDissolve).toHaveBeenCalledWith(1);
  });

  it("PCでは、行を右クリックした点にメニューを開き、そこからも解除できる", async () => {
    const props = renderList();

    fireEvent.contextMenu(screen.getByRole("button", { name: "Split 1" }), { clientX: 90, clientY: 40 });
    const menu = screen.getByRole("menu", { name: "Actions for Split 1" });
    expect(menu.style.left).toBe("90px");
    expect(menu.style.top).toBe("40px");
    await userEvent.click(within(menu).getByRole("menuitem", { name: "Dissolve" }));

    expect(props.onDissolve).toHaveBeenCalledWith(1);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("PC向けの表示を切ると、行の［…］から分割を解除する", async () => {
    turnDesktopOptimizationOff();
    const props = renderList();

    expect(screen.queryByRole("button", { name: "Dissolve Split 1" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Actions for Split 1" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Dissolve" }));

    expect(props.onDissolve).toHaveBeenCalledWith(1);
  });
});
