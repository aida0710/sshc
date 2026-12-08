import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import type { TerminalWorkspace } from "../api/terminalWorkspaces";
import type { RunTargetActivitySource } from "./sessionActivity";
import { SessionActivityList } from "./SessionActivityList";

const workspaces: TerminalWorkspace[] = [{ id: "default", name: "", hidden: false, builtIn: true }];

function session(id: string, programStatus?: TerminalSession["programStatus"]): TerminalSession {
  return {
    id, kind: "ssh", workspaceId: "default", alias: id, title: id, startedAt: "2026-12-08T09:00:00Z", state: "connected", problem: "",
    ...(programStatus === undefined ? {} : { programStatus }),
  };
}

function source(sessions: TerminalSession[], runTarget: string | null = null): RunTargetActivitySource {
  return { runTarget, sessions, workspaces, unread: new Set(), seenProgramStatus: new Map() };
}

function renderList(sources: RunTargetActivitySource[]) {
  const onSelect = vi.fn();
  const view = render(<SessionActivityList sources={sources} showHidden={false} selected={{ runTarget: null, sessionId: "r100" }} onSelect={onSelect} />);
  return { ...view, onSelect };
}

describe("SessionActivityList", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: Date.parse("2026-12-08T09:12:30Z"), toFake: ["Date"] });
  });
  afterEach(() => vi.useRealTimers());

  it("行に、状態が変わってからの時間と、プログラムの最新の文を出す", () => {
    renderList([source([session("r100", { state: "working", version: 1, changedAt: "2026-12-08T09:00:00Z", message: "Editing App.tsx" })])]);

    const row = screen.getByRole("button", { name: "r100" });
    expect(row).toHaveTextContent("12m");
    expect(row.querySelector("[data-activity-message]")).toHaveAttribute("data-activity-message", "capsule");
    expect(row).toHaveAccessibleDescription(/Editing App\.tsx/);
    expect(row).toHaveAttribute("aria-current", "true");
  });

  it("行の名前は、ワークスペースごとの並びと同じく、プログラムの印とミュートの印を付けて出す", () => {
    const muted: TerminalSession = {
      ...session("mirage", { state: "working", version: 1, changedAt: "2026-12-08T09:00:00Z" }),
      presentation: { displayTitle: "vim ~/src", titleSource: "program", titlePinned: false, program: "vim", directory: "~/src" }, muted: true,
    };
    renderList([source([muted])]);

    const row = screen.getByRole("button", { name: "vim ~/src" });
    expect(row.querySelector('[data-program="vim"]')).not.toBeNull();
    expect(row.querySelector("[data-muted-mark]")).not.toBeNull();
  });

  it("待っているものと失敗したものの文は、枠で囲む", () => {
    renderList([source([
      session("mirage", { state: "blocked", kind: "question", message: "Overwrite config.toml?", version: 1, changedAt: "2026-12-08T09:10:00Z" }),
      session("pelican", { state: "error", message: "rsync failed", version: 1, changedAt: "2026-12-08T09:11:00Z" }),
    ])]);

    for (const name of ["mirage", "pelican"]) {
      expect(screen.getByRole("button", { name }).querySelector("[data-activity-message]")).toHaveAttribute("data-activity-message", "framed");
    }
  });

  it("ほかのエンジンのセッションもあるときは、行にエンジンの名前を添える", () => {
    renderList([
      source([session("r100")]),
      source([session("mirage", { state: "blocked", version: 1, changedAt: "2026-12-08T09:10:00Z" })], "pelican"),
    ]);

    expect(within(screen.getByRole("list", { name: "Waiting" })).getByRole("button", { name: "mirage" })).toHaveAccessibleDescription(/Main · pelican/);
    expect(screen.getByRole("button", { name: "r100" })).toHaveAccessibleDescription(/Main · localhost/);
  });

  it("行が消えると、動きの無い所ではすぐに一覧から除く", () => {
    const { rerender, onSelect } = renderList([source([session("r100"), session("mirage")])]);

    rerender(<SessionActivityList sources={[source([session("r100")])]} showHidden={false} selected={null} onSelect={onSelect} />);

    expect(screen.queryByRole("button", { name: "mirage" })).not.toBeInTheDocument();
  });
});
