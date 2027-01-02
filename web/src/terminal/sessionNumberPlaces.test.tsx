import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import type { TerminalWorkspace } from "../api/terminalWorkspaces";
import { SplitGroupList } from "../splitView/SplitGroupList";
import { SplitSessionPicker } from "../splitView/SplitSessionPicker";
import { TerminalSplitView } from "../splitView/TerminalSplitView";
import { useSplitView, type SplitViewController } from "../splitView/useSplitView";
import { hoverCardOpenDelayMs } from "../ui/useHoverCard";
import { mobileViewportQuery } from "../ui/useMediaQuery";
import { SessionActivityList } from "./SessionActivityList";
import type { ActivitySession, RunTargetActivitySource } from "./sessionActivity";
import { SessionCloseConfirmation } from "./SessionCloseConfirmation";
import { useSessionHoverCardRows } from "./sessionHoverCardContext";
import { SessionHoverCardLayer } from "./SessionHoverCardLayer";
import { SessionList } from "./SessionList";
import { SessionNamesList } from "./SessionNamesList";
import { sessionNumbers } from "./sessionNumbers";
import { SessionNumbersContext } from "./sessionNumbersContext";
import { SessionOverviewTile } from "./SessionOverviewTile";
import { TerminalHeader } from "./TerminalHeader";

// 名前と接続先が同じセッションの番号は、セッションの名前を出すどの所にも出る。見えている字だけでなく、読み上げの
// 名前にも入ることを、所ごとに確かめる。

function shellAtHome(id: string, startedAt: string): TerminalSession {
  return {
    id, kind: "shell", workspaceId: "default", title: "bash", startedAt, state: "connected", problem: "",
    presentation: { displayTitle: "bash ~", titleSource: "program", titlePinned: false, program: "bash", directory: "~" },
  };
}

const first = shellAtHome("first", "2027-01-02T09:00:00Z");
const second = shellAtHome("second", "2027-01-02T09:01:00Z");
const shells = [first, second];
const workspaces: TerminalWorkspace[] = [{ id: "default", name: "", hidden: false, builtIn: true }];

function sourceOn(runTarget: string | null, sessions: TerminalSession[]): RunTargetActivitySource {
  return { runTarget, sessions, workspaces, unread: new Set(), seenProgramStatus: new Map() };
}

function entryOf(session: TerminalSession): ActivitySession {
  return { session, runTarget: null, workspaceName: "Main", unread: false, programStatus: null };
}

function renderNumbered(shown: ReactNode, sources = [sourceOn(null, shells)]) {
  return render(<SessionNumbersContext.Provider value={sessionNumbers(sources)}>{shown}</SessionNumbersContext.Provider>);
}

// buttonNames は、container の中のボタンのうち、読み上げの名前に「bash」を含むものの名前を、並んだ順に返す。
function buttonNames(container: HTMLElement): (string | null)[] {
  return within(container).getAllByRole("button", { name: /bash/ }).map((button) => button.getAttribute("aria-label") ?? button.textContent);
}

// stubNarrowableScreen は、PC の幅の画面だと答えさせる。返す関数を呼ぶと、スマホの幅に変わる。分割表示は PC の幅で
// 作るので、作ったあとに狭くする。
function stubNarrowableScreen(): () => void {
  let narrow = false;
  const listeners = new Set<() => void>();
  vi.stubGlobal("matchMedia", (query: string) => ({
    get matches() { return narrow && query === mobileViewportQuery; },
    media: query,
    addEventListener: (_type: string, listener: () => void) => { listeners.add(listener); },
    removeEventListener: (_type: string, listener: () => void) => { listeners.delete(listener); },
  }));
  return () => {
    narrow = true;
    for (const listener of listeners) listener();
  };
}

function SessionRows() {
  return (
    <SessionList sessions={shells} selected={null} atSessionLimit={false} busy={false} onSelect={vi.fn()} onClose={vi.fn()}
      onRename={vi.fn(async () => true)} onUnpinTitle={vi.fn(async () => true)} onDuplicate={vi.fn()} moveTargets={[]}
      onMoveToWorkspace={vi.fn()} heldSessionId={null} onHoldSession={vi.fn()} onMove={vi.fn()} />
  );
}

describe("名前と接続先が同じセッションの番号", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("サイドバーの行では、名前の後ろに出て、行とボタンの読み上げの名前にも入る", () => {
    const { container } = renderNumbered(<SessionRows />);

    expect(buttonNames(container)).toEqual(["bash ~", "Duplicate bash", "Close bash", "bash ~ 2", "Duplicate bash 2", "Close bash 2"]);
    expect(screen.getByRole("button", { name: "bash ~ 2" })).toHaveTextContent("bash ~ 2");
    expect(screen.getByRole("button", { name: "bash ~" })).not.toHaveTextContent("2");
  });

  it("サイドバーの行のメニューと、名前を変える欄の読み上げの名前にも入る", () => {
    renderNumbered(<SessionRows />);

    fireEvent.contextMenu(screen.getByRole("button", { name: "bash ~ 2" }));
    expect(screen.getByRole("menu", { name: "Actions for bash 2" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    expect(screen.getByRole("textbox", { name: "New name for bash 2" })).toHaveValue("bash");
  });

  it("状態ごとの並びでは、行のセッションが動いている sshc エンジンの番号を出す", () => {
    const sources = [sourceOn(null, [first]), sourceOn("pelican", shells)];
    const { container } = renderNumbered(<SessionActivityList sources={sources} showHidden={false} selected={null} onSelect={vi.fn()} />, sources);

    expect(buttonNames(container)).toEqual(["bash ~", "bash ~", "bash ~ 2"]);
    expect(screen.getByRole("button", { name: "bash ~ 2" })).toHaveTextContent("bash ~ 2");
  });

  it("行に載せたときのカードの名前に入る", () => {
    vi.useFakeTimers();
    function HoveredRow() {
      const hoverCardRow = useSessionHoverCardRows();
      return <p {...hoverCardRow("second", "pelican")}>row</p>;
    }
    const entries = shells.map((session) => ({ ...entryOf(session), runTarget: "pelican" }));
    renderNumbered(<SessionHoverCardLayer runTarget={null} entries={entries} onSelect={vi.fn()}><HoveredRow /></SessionHoverCardLayer>, [sourceOn("pelican", shells)]);

    fireEvent.pointerOver(screen.getByText("row"), { pointerType: "mouse" });
    act(() => { vi.advanceTimersByTime(hoverCardOpenDelayMs); });
    expect(screen.getByRole("tooltip")).toHaveTextContent("bash ~ 2");
  });

  it("ターミナルのヘッダーでは、名前の後ろに出て、スマホの全体表示を開くボタンの名前にも入る", () => {
    renderNumbered(
      <TerminalHeader session={second} link={{ phase: "live" }} mobile vpnProfile="" onOpenNavigation={undefined} onOpenOverview={vi.fn()}
        headerDrag={undefined} programBackground={null}>{null}</TerminalHeader>,
    );

    expect(screen.getByRole("button", { name: "bash ~ 2, show all sessions" })).toBeInTheDocument();
    expect(screen.getByText("bash").closest("p")).toHaveTextContent("bash ~ 2");
  });

  it("スマホのセッションの全体表示では、タイルの名前に出る", () => {
    renderNumbered(<ul><SessionOverviewTile entry={entryOf(second)} preview={null} area={{ left: 0, top: 0, width: 1, height: 1 }} current={false}
      hidden={false} buttonRef={undefined} previewRef={undefined} onChoose={vi.fn()} /></ul>);

    expect(screen.getByRole("button", { name: "bash ~ 2" })).toHaveTextContent("bash ~ 2");
  });

  it("分割に加えるセッションの選択に出る", () => {
    renderNumbered(<SplitSessionPicker sessions={shells} onSelect={vi.fn()} onClose={vi.fn()} />);

    expect(buttonNames(document.body)).toEqual(["bash ~", "bash ~ 2"]);
    expect(screen.getByRole("button", { name: "bash ~ 2" })).toHaveTextContent("bash ~ 2");
  });

  it("サイドバーの分割表示の行に出る", () => {
    const view = {
      root: { direction: "horizontal" as const, ratio: 50, first: { sessionId: "first" }, second: { sessionId: "second" } },
      activeSessionId: "first", focusMode: false, focusRevision: 0,
    };
    renderNumbered(<SplitGroupList groups={[{ number: 1, view }]} sessions={shells} selected={1} onSelect={vi.fn()} onSelectSession={vi.fn()} onDissolve={vi.fn()} />);

    expect(screen.getByRole("button", { name: "bash ~ in Split 1" })).not.toHaveTextContent("2");
    expect(screen.getByRole("button", { name: "bash ~ 2 in Split 1" })).toHaveTextContent("bash ~ 2");
  });

  it("スマホで分割表示のペインを切り替えるタブに出る", () => {
    const narrowTheScreen = stubNarrowableScreen();
    let splitView: SplitViewController | undefined;
    function Panes() {
      splitView = useSplitView({ sessions: shells, runTarget: null });
      return <TerminalSplitView splitView={splitView} sessions={shells} retainedTerminals={0} renderTerminal={() => null} />;
    }
    renderNumbered(<Panes />);
    act(() => splitView?.selectSession("first"));
    act(() => splitView?.split({ sourceSessionId: "second", targetSessionId: "first", edge: "right" }));
    act(narrowTheScreen);

    expect(within(screen.getByRole("navigation")).getAllByRole("button").map((tab) => tab.textContent)).toEqual(["bash ~", "bash ~ 2"]);
  });

  it("閉じる前の確認の見出しに入る", () => {
    renderNumbered(<SessionCloseConfirmation session={second} concern={null} onCancel={vi.fn()} onConfirm={vi.fn()} />);

    expect(screen.getByRole("heading")).toHaveTextContent("Close bash ~ 2 on localhost?");
  });

  it("接続名がそのまま名前のセッションでは、番号が付いても、閉じる前の確認で接続名をくり返さない", () => {
    const onPelican = shells.map((session): TerminalSession => ({
      ...session, kind: "ssh", alias: "pelican", title: "pelican", presentation: { displayTitle: "pelican", titleSource: "connection", titlePinned: false },
    }));
    renderNumbered(<SessionCloseConfirmation session={onPelican[1]!} concern={null} onCancel={vi.fn()} onConfirm={vi.fn()} />, [sourceOn(null, onPelican)]);

    expect(screen.getByRole("heading")).toHaveTextContent("Close pelican 2?");
  });

  it("終わるセッションの名前の一覧に出る", () => {
    renderNumbered(<SessionNamesList sessions={shells} label="Sessions that end" />);

    const rows = within(screen.getByRole("list", { name: "Sessions that end" })).getAllByRole("listitem");
    expect(rows[0]).not.toHaveTextContent("2");
    expect(rows[1]).toHaveTextContent("bash ~ 2");
  });
});
