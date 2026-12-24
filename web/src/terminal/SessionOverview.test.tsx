import { fireEvent, render, screen, within } from "@testing-library/react";
import { useRef } from "react";
import { describe, expect, it, vi } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import { rowProgramStatus } from "./programStatus";
import type { ScreenPreview } from "./screenPreview";
import { createScreenPreviewStore, type ScreenPreviewStore } from "./screenPreviewStore";
import type { ActivitySession } from "./sessionActivity";
import { SessionOverview } from "./SessionOverview";
import { useSessionOverview } from "./useSessionOverview";

function entry(id: string, programStatus?: TerminalSession["programStatus"]): ActivitySession {
  const session: TerminalSession = {
    id, kind: "ssh", workspaceId: "default", alias: id, title: id, startedAt: "2026-12-08T09:00:00Z", state: "connected", problem: "",
    ...(programStatus === undefined ? {} : { programStatus }),
  };
  return { session, runTarget: null, workspaceName: "Main", unread: false, programStatus: rowProgramStatus(session, new Map()) };
}

// key は activityRowKey と同じ形（このマシンのエンジンは空の名前）。
const key = (id: string) => `\n${id}`;

function screenSaying(text: string): ScreenPreview {
  return { cols: 20, rows: [[{ text, bold: false, dim: false }]] };
}

function Overview({ entries, previews, shown, available = true, onShow }: {
  entries: ActivitySession[];
  previews: ScreenPreviewStore;
  shown: string;
  available?: boolean;
  onShow: (key: string) => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const origin = useRef<HTMLDivElement>(null);
  const controls = useSessionOverview({ shownKey: key(shown), available, frame, origin, onShow });
  return (
    <div ref={frame}>
      <div ref={origin} />
      <button type="button" onClick={controls.open}>Open the overview</button>
      <SessionOverview controls={controls} entries={entries} previews={previews} />
    </div>
  );
}

function renderOverview(entries: ActivitySession[], { shown = "r100", previews = createScreenPreviewStore() }: { shown?: string; previews?: ScreenPreviewStore } = {}) {
  const onShow = vi.fn();
  const view = render(<Overview entries={entries} previews={previews} shown={shown} onShow={onShow} />);
  fireEvent.click(screen.getByRole("button", { name: "Open the overview" }));
  return { ...view, onShow, previews };
}

describe("SessionOverview", () => {
  it("開くと、セッションをタイルで並べ、出ていたセッションのタイルに印を付けてフォーカスする", () => {
    renderOverview([entry("r100"), entry("mirage")]);

    const overview = screen.getByRole("dialog", { name: "Sessions" });
    const tiles = within(overview).getAllByRole("button").filter((button) => button.closest("[data-session-overview-tile]") !== null);
    expect(tiles.map((tile) => tile.getAttribute("aria-label"))).toEqual(["r100", "mirage"]);
    expect(within(overview).getByRole("button", { name: "r100" })).toHaveAttribute("aria-current", "true");
    expect(within(overview).getByRole("button", { name: "r100" })).toHaveFocus();
  });

  it("タイルに最後の画面とプログラムの最新の文を出し、画面の無いセッションにはそう出す", () => {
    const previews = createScreenPreviewStore();
    previews.register(key("r100"), () => screenSaying("r100 $ make test"));
    renderOverview([
      entry("r100"),
      entry("mirage", { state: "blocked", kind: "question", message: "Overwrite config.toml?", version: 1, changedAt: "2026-12-08T09:10:00Z" }),
    ], { previews });

    const r100 = screen.getByRole("button", { name: "r100" });
    expect(r100.querySelector("[data-screen-preview]")).toHaveTextContent("r100 $ make test");
    const mirage = screen.getByRole("button", { name: "mirage" });
    expect(mirage).toHaveTextContent("No preview");
    expect(mirage).toHaveAccessibleDescription(/Overwrite config\.toml\?/);
  });

  it("同じ名前のセッションが並んでも、タイルの接続先で見分けられる", () => {
    const shellOn = (alias: string): ActivitySession => {
      const { session, ...rest } = entry(alias);
      return { ...rest, session: { ...session, presentation: { displayTitle: "bash ~", titleSource: "program", program: "bash", directory: "~", titlePinned: false } } };
    };
    renderOverview([shellOn("mirage"), shellOn("dunlin")], { shown: "mirage" });

    const tiles = screen.getAllByRole("button", { name: "bash ~" });
    expect(tiles.map((tile) => tile.querySelector("[data-session-destination]")?.textContent)).toEqual(["mirage", "dunlin"]);
    expect(tiles[1]).toHaveAccessibleDescription("dunlin");
  });

  it("名前が接続名と同じセッションのタイルには、同じ名前をくり返さない", () => {
    renderOverview([entry("r100")]);

    expect(screen.getByRole("button", { name: "r100" }).querySelector("[data-session-destination]")).toBeNull();
  });

  it("縮小画面は開いたときの画面にし、開いているあいだに出力が進んでも替えない", () => {
    const previews = createScreenPreviewStore();
    let shown = "pelican $";
    previews.register(key("r100"), () => screenSaying(shown));
    const entries = [entry("r100")];
    const { rerender, onShow } = renderOverview(entries, { previews });

    shown = "pelican $ ls";
    rerender(<Overview entries={[...entries]} previews={previews} shown="r100" onShow={onShow} />);
    expect(screen.getByRole("button", { name: "r100" }).querySelector("[data-screen-preview]")).toHaveTextContent(/^pelican \$$/);
  });

  it("ほかのセッションのタイルを押すと、そのセッションへ移って閉じる", () => {
    const { onShow } = renderOverview([entry("r100"), entry("mirage")]);

    fireEvent.click(screen.getByRole("button", { name: "mirage" }));

    expect(onShow).toHaveBeenCalledWith(key("mirage"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("出ていたセッションのタイル、［閉じる］、Esc では、移らずに閉じる", () => {
    for (const leave of [
      () => fireEvent.click(screen.getByRole("button", { name: "r100" })),
      () => fireEvent.click(screen.getByRole("button", { name: "Close" })),
      () => fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" }),
    ]) {
      const { onShow, unmount } = renderOverview([entry("r100"), entry("mirage")]);
      leave();
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(onShow).not.toHaveBeenCalled();
      unmount();
    }
  });

  it("開いているあいだに、ほかの所でセッションが替わったり、横向きになったりしたら閉じる", () => {
    const previews = createScreenPreviewStore();
    const entries = [entry("r100"), entry("mirage")];
    const { rerender, onShow } = renderOverview(entries, { previews });

    rerender(<Overview entries={entries} previews={previews} shown="mirage" onShow={onShow} />);
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Open the overview" }));
    rerender(<Overview entries={entries} previews={previews} shown="mirage" available={false} onShow={onShow} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
