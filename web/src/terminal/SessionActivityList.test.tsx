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

const bashInHome: NonNullable<TerminalSession["presentation"]> = { displayTitle: "bash ~", titleSource: "program", titlePinned: false, program: "bash", directory: "~" };

// bashSession は、ホームで待っている bash の SSH のセッション。sshc エンジンが付ける名前は、どの接続先でも同じになる。
function bashSession(alias: string): TerminalSession {
  return { ...session(alias), presentation: bashInHome };
}

function localShell(id: string): TerminalSession {
  const { alias: _alias, ...shell } = session(id);
  return { ...shell, kind: "shell", title: "bash", presentation: bashInHome };
}

const working = (shown: TerminalSession): TerminalSession => ({ ...shown, programStatus: { state: "working", version: 1, changedAt: "2026-12-08T09:10:00Z" } });
const blocked = (shown: TerminalSession): TerminalSession => ({ ...shown, programStatus: { state: "blocked", version: 1, changedAt: "2026-12-08T09:10:00Z" } });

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

  it("行の名前は、ワークスペースごとの並びと同じく、プログラムの印を付けて出す", () => {
    const vim: TerminalSession = {
      ...session("mirage", { state: "working", version: 1, changedAt: "2026-12-08T09:00:00Z" }),
      presentation: { displayTitle: "vim ~/src", titleSource: "program", titlePinned: false, program: "vim", directory: "~/src" },
    };
    renderList([source([vim])]);

    const row = screen.getByRole("button", { name: "vim ~/src" });
    expect(row.querySelector('[data-program="vim"]')).not.toBeNull();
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

  it("名前が同じセッションでも、2行目の接続先で見分けられる", () => {
    renderList([source([bashSession("r100"), bashSession("pelican"), localShell("local")])]);

    const [onR100, onPelican, local] = screen.getAllByRole("button", { name: "bash ~" });
    expect(onR100).toHaveAccessibleDescription("r100 · Main");
    expect(onPelican).toHaveAccessibleDescription("pelican · Main");
    expect(local).toHaveAccessibleDescription("localhost · Main");
  });

  it("名前が接続名と同じ行では、2行目の接続先を省いてワークスペースだけにする", () => {
    const named: TerminalSession = { ...bashSession("mirage"), presentation: { displayTitle: "mirage", titleSource: "user", titlePinned: true } };
    renderList([source([session("r100"), named])]);

    expect(screen.getByRole("button", { name: "r100" })).toHaveAccessibleDescription("Main");
    expect(screen.getByRole("button", { name: "mirage" })).toHaveAccessibleDescription("Main");
  });

  it("名前と接続名とワークスペースが同じ行でも、2行目は空にならない", () => {
    const sameName: TerminalWorkspace[] = [{ id: "default", name: "r100", hidden: false, builtIn: true }];
    renderList([{ ...source([session("r100")]), workspaces: sameName }]);

    expect(screen.getByRole("button", { name: "r100" })).toHaveAccessibleDescription("r100");
  });

  it("ほかのエンジンのセッションもあるときは、そのエンジンの行に、カードと同じ順でエンジンの名前を添える", () => {
    renderList([
      source([bashSession("r100")]),
      source([working(bashSession("mirage")), blocked(session("dunlin"))], "pelican"),
    ]);

    expect(within(screen.getByRole("list", { name: "Other" })).getByRole("button", { name: "bash ~" })).toHaveAccessibleDescription("r100 · Main");
    expect(within(screen.getByRole("list", { name: "Working" })).getByRole("button", { name: "bash ~" })).toHaveAccessibleDescription("mirage · Main · pelican");
    expect(screen.getByRole("button", { name: "dunlin" })).toHaveAccessibleDescription(/^Main · pelican/);
  });

  it("ほかのエンジンのローカルシェルは、接続先がエンジンの名前なので、同じ名前を2度書かない", () => {
    const renamed: TerminalSession = { ...localShell("renamed"), presentation: { displayTitle: "pelican", titleSource: "user", titlePinned: true } };
    renderList([source([session("r100")]), source([localShell("shell"), renamed], "pelican")]);

    expect(screen.getByRole("button", { name: "bash ~" })).toHaveAccessibleDescription("pelican · Main");
    expect(screen.getByRole("button", { name: "pelican" })).toHaveAccessibleDescription("Main");
  });

  it("セッションのあるエンジンが1つだけなら、行にエンジンの名前を添えない", () => {
    renderList([source([]), source([bashSession("mirage")], "pelican")]);

    expect(screen.getByRole("button", { name: "bash ~" })).toHaveAccessibleDescription("mirage · Main");
  });

  it("行が消えると、動きの無い所ではすぐに一覧から除く", () => {
    const { rerender, onSelect } = renderList([source([session("r100"), session("mirage")])]);

    rerender(<SessionActivityList sources={[source([session("r100")])]} showHidden={false} selected={null} onSelect={onSelect} />);

    expect(screen.queryByRole("button", { name: "mirage" })).not.toBeInTheDocument();
  });
});
