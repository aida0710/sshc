import { act, cleanup, createEvent, fireEvent, render, renderHook, screen, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { currentSettings } from "../settings/settingsStore";
import { resetMouseDesktopForTests, showTouchScreen } from "../testing/mouseDesktop";
import { fakeSettingsServer } from "../testing/settingsServer";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import type { TerminalSession } from "../api/terminalSessions";
import type { TerminalWorkspace } from "../api/terminalWorkspaces";
import type { TerminalSessionsState } from "./sessions";
import { SessionClosingContext, type SessionClosing } from "./sessionClosingContext";
import { sessionDragMimeType } from "./sessionDrag";
import { holdSession, useHeldSession } from "./useHeldSession";
import type { TerminalWorkspacesState } from "./useTerminalWorkspaces";
import { WorkspaceTree } from "./WorkspaceTree";

const workspaces: TerminalWorkspace[] = [
  { id: "default", name: "", hidden: false, builtIn: true },
  { id: "agents", name: "", hidden: true, builtIn: true },
  { id: "w1", name: "sshc dev", hidden: false, builtIn: false },
];

const session = (id: string, workspaceId: string, extra: Partial<TerminalSession> = {}): TerminalSession => ({
  id, kind: "shell", workspaceId, title: id, startedAt: "2026-10-22T00:00:00Z", state: "connected", problem: "", ...extra,
});

function workspacesState(overrides: Partial<TerminalWorkspacesState> = {}): TerminalWorkspacesState {
  return {
    workspaces, maxWorkspaces: 50, problem: "", dismissProblem: vi.fn(),
    create: vi.fn(async () => null), update: vi.fn(async () => true), remove: vi.fn(async () => true),
    move: vi.fn(async () => true),
    ...overrides,
  };
}

function sessionsState(overrides: Partial<TerminalSessionsState> = {}): TerminalSessionsState {
  return {
    sessions: [], closed: [], maxSessions: 50, busy: false, problem: "", dismissProblem: vi.fn(), remoteRefusal: null, remoteRefusalAt: null, openingRefused: false, opening: false, loaded: true, listReceived: true, restoreOffer: undefined,
    rename: vi.fn(async () => true), open: vi.fn(async () => null), openEach: vi.fn(async () => []), reconnect: vi.fn(async () => true),
    stopReconnect: vi.fn(async () => true), answerHostKey: vi.fn(async () => true), answerPasswordSave: vi.fn(async () => true),
    close: vi.fn(async () => ({ kind: "closed" as const })), undoClose: vi.fn(async () => "restored" as const), closeAll: vi.fn(async () => []),
    refresh: vi.fn(async () => undefined), markExited: vi.fn(), programStateChanged: vi.fn(), moveSession: vi.fn(async () => true),
    ...overrides,
  };
}

function renderTree(options: {
  sessions?: TerminalSession[];
  selected?: string | null;
  workspaces?: Partial<TerminalWorkspacesState>;
  terminalSessions?: Partial<TerminalSessionsState>;
  aliases?: string[];
  unread?: ReadonlySet<string>;
  extra?: Partial<Parameters<typeof WorkspaceTree>[0]>;
  closing?: SessionClosing;
} = {}) {
  const props = {
    workspaces: workspacesState(options.workspaces),
    terminalSessions: sessionsState(options.terminalSessions),
    sessions: options.sessions ?? [session("main-shell", "default"), session("agent-shell", "agents"), session("dev-shell", "w1")],
    selected: options.selected ?? null,
    onSelect: vi.fn(),
    onDuplicate: vi.fn(),
    onOpenShell: vi.fn(),
    onConnect: vi.fn(),
    aliases: options.aliases ?? [],
    ...(options.unread === undefined ? {} : { unreadBySession: options.unread }),
    ...options.extra,
  };
  // wrap は、木を閉じる動きの文脈（SessionClosingContext）で包む。描き直しのときも同じに包む。
  const wrap = (tree: ReactElement) => options.closing === undefined ? tree : <SessionClosingContext.Provider value={options.closing}>{tree}</SessionClosingContext.Provider>;
  const view = render(wrap(<WorkspaceTree {...props} />));
  // rerenderWith は、同じ木を、props の一部を替えて描き直す。
  const rerenderWith = (changed: Partial<Parameters<typeof WorkspaceTree>[0]>) => view.rerender(wrap(<WorkspaceTree {...props} {...changed} />));
  return { ...props, rerenderWith };
}

// jsdom has no DataTransfer; this one carries what a drag sets between events.
function dragData() {
  const values = new Map<string, string>();
  return {
    get types() { return [...values.keys()]; },
    setData: (type: string, value: string) => { values.set(type, value); },
    getData: (type: string) => values.get(type) ?? "",
    effectAllowed: "",
    dropEffect: "",
  };
}

// The row a workspace is dragged by, and the item (its row and its sessions) another workspace is dropped on.
function workspaceRow(name: string): HTMLElement {
  return screen.getByRole("button", { name: new RegExp(`^${name}`) }).parentElement!;
}

function workspaceItem(name: string): HTMLElement {
  const item = workspaceRow(name).closest("li");
  if (item === null) throw new Error(`no workspace ${name}`);
  // jsdom lays nothing out; each workspace is 100px tall from the top of the page.
  item.getBoundingClientRect = () => ({ top: 0, bottom: 100, height: 100, left: 0, right: 200, width: 200, x: 0, y: 0, toJSON: () => ({}) });
  return item;
}

// jsdom has no DragEvent either, so the pointer's height is put on the event by hand.
function dragAt(kind: "dragOver" | "drop", element: HTMLElement, { clientY, dataTransfer }: { clientY: number; dataTransfer: ReturnType<typeof dragData> }) {
  const event = createEvent[kind](element, { dataTransfer });
  Object.defineProperty(event, "clientY", { value: clientY });
  fireEvent(element, event);
}

function sessionRow(name: string): HTMLElement {
  const row = screen.getByText(name).closest("li");
  if (row === null) throw new Error(`no row for ${name}`);
  return row;
}

afterEach(() => {
  vi.restoreAllMocks();
  resetMouseDesktopForTests();
  // つかんでいるセッションはページに1つなので、テストが終えなかったドラッグは次のテストに残る。
  act(() => holdSession(null));
});

describe("WorkspaceTree", () => {
  it.each(["remote_engine_vault_locked", "remote_engine_incompatible", "remote_engine_unreachable"])(
    "leaves the run target's %s refusal to the terminal area",
    (code) => {
      renderTree({ terminalSessions: { remoteRefusal: new ApiError(code, 409, null) } });
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    },
  );

  it("groups sessions by workspace and leaves the hidden agents workspace out", () => {
    renderTree();
    const tree = screen.getByRole("list", { name: "Workspaces" });
    expect(within(tree).getByRole("button", { name: /^Main/ })).toBeInTheDocument();
    expect(within(tree).getByRole("button", { name: /^sshc dev/ })).toBeInTheDocument();
    expect(within(tree).queryByText("agent-shell")).not.toBeInTheDocument();
    expect(within(tree).getByText("main-shell")).toBeInTheDocument();
    expect(within(tree).getByText("dev-shell")).toBeInTheDocument();
  });

  describe("セッションの履歴で着いたセッションの行", () => {
    // jsdom は並べないのでスクロールもしない。送った行だけを残す。
    function watchScrolls() {
      const scrolled: { row: string | null; options: ScrollIntoViewOptions | undefined }[] = [];
      Object.defineProperty(Element.prototype, "scrollIntoView", {
        configurable: true,
        value(this: Element, options?: ScrollIntoViewOptions) {
          scrolled.push({ row: this.getAttribute("data-session-row"), options });
        },
      });
      return scrolled;
    }
    afterEach(() => {
      Reflect.deleteProperty(Element.prototype, "scrollIntoView");
    });

    it("着いたセッションの行を、一覧の見える位置へなめらかに送る", () => {
      const scrolled = watchScrolls();
      const tree = renderTree({ sessions: [session("one", "default"), session("three", "w1")] });

      tree.rerenderWith({ revealSession: { sessionId: "three", serial: 1 } });

      expect(scrolled).toEqual([{ row: "three", options: { block: "nearest", inline: "nearest", behavior: "smooth" } }]);
    });

    it("たたんだワークスペースの中のセッションなら、ワークスペースを開いてから送る", () => {
      const scrolled = watchScrolls();
      fakeSettingsServer({ state: { facts: {}, interface: { collapsedTerminalWorkspaces: '["w1"]' } } });
      const tree = renderTree({ sessions: [session("one", "default"), session("three", "w1")] });
      expect(screen.queryByText("three")).not.toBeInTheDocument();

      tree.rerenderWith({ revealSession: { sessionId: "three", serial: 1 } });

      expect(screen.getByText("three")).toBeInTheDocument();
      expect(scrolled.map((entry) => entry.row)).toEqual(["three"]);
    });

    it("動きを減らす設定では、なめらかに送らずにすぐ移す", () => {
      const scrolled = watchScrolls();
      const original = window.matchMedia;
      window.matchMedia = ((query: string) => ({
        matches: query === "(prefers-reduced-motion: reduce)", media: query, addEventListener: () => undefined, removeEventListener: () => undefined,
      })) as unknown as typeof window.matchMedia;
      try {
        const tree = renderTree({ sessions: [session("one", "default"), session("three", "w1")] });
        tree.rerenderWith({ revealSession: { sessionId: "three", serial: 1 } });
      } finally {
        window.matchMedia = original;
      }

      expect(scrolled[0]?.options?.behavior).toBe("auto");
    });

    it("同じ頼みは一度だけ送り、同じセッションでも新しい頼みならもう一度送る", () => {
      const scrolled = watchScrolls();
      const tree = renderTree({ sessions: [session("one", "default"), session("three", "w1")] });

      tree.rerenderWith({ revealSession: { sessionId: "three", serial: 1 } });
      tree.rerenderWith({ revealSession: { sessionId: "three", serial: 1 }, selected: "three" });
      tree.rerenderWith({ revealSession: { sessionId: "three", serial: 2 }, selected: "three" });

      expect(scrolled.map((entry) => entry.row)).toEqual(["three", "three"]);
    });
  });

  it("状態ごとの並びに切り替えると、待っているセッションを先に並べ、選んだ並べ方を覚える", async () => {
    fakeSettingsServer();
    const user = userEvent.setup();
    renderTree({
      sessions: [
        session("main-shell", "default"),
        session("dev-shell", "w1", { programStatus: { state: "blocked", kind: "permission", message: "Run npm test?", version: 2, changedAt: "2026-10-22T00:01:00Z" } }),
      ],
    });

    await user.click(screen.getByRole("button", { name: "Group by status" }));

    expect(screen.getByRole("button", { name: "Group by status" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual(["Waiting", "Other"]);
    expect(within(screen.getByRole("list", { name: "Waiting" })).getByRole("button", { name: "dev-shell" })).toHaveAccessibleDescription(/sshc dev.*Run npm test\?/);
    expect(currentSettings()?.state.interface?.sessionListGrouping).toBe("status");
  });

  it("状態ごとの並びで、ほかのリモートセッションのセッションを押すと、そのリモートセッションで開く", async () => {
    fakeSettingsServer({ state: { facts: {}, interface: { sessionListGrouping: "status" } } });
    const user = userEvent.setup();
    const onShowSessionOnRunTarget = vi.fn();
    const sessions = [session("main-shell", "default")];
    const props = renderTree({
      sessions,
      extra: {
        onShowSessionOnRunTarget,
        activitySources: [
          { runTarget: null, sessions, workspaces, unread: new Set(), seenProgramStatus: new Map() },
          { runTarget: "pelican", sessions: [session("mirage", "default")], workspaces, unread: new Set(), seenProgramStatus: new Map() },
        ],
      },
    });

    await user.click(screen.getByRole("button", { name: "mirage" }));
    expect(onShowSessionOnRunTarget).toHaveBeenCalledWith({ runTarget: "pelican", sessionId: "mirage" });

    await user.click(screen.getByRole("button", { name: "main-shell" }));
    expect(props.onSelect).toHaveBeenCalledWith("main-shell");
    expect(screen.getByRole("button", { name: "mirage" })).toHaveAccessibleDescription(/pelican/);
  });

  it("shows hidden workspaces from the heading menu and remembers it", async () => {
    fakeSettingsServer();
    const user = userEvent.setup();
    renderTree();
    await user.click(screen.getByRole("button", { name: "Workspace list actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Show hidden workspaces" }));
    expect(screen.getByText("agent-shell")).toBeInTheDocument();
    expect(currentSettings()?.state.interface?.showHiddenTerminalWorkspaces).toBe("true");
  });

  it("folds a workspace and keeps it folded", async () => {
    fakeSettingsServer();
    const user = userEvent.setup();
    renderTree();
    await user.click(screen.getByRole("button", { name: /^sshc dev/ }));
    expect(screen.queryByText("dev-shell")).not.toBeInTheDocument();
    expect(currentSettings()?.state.interface?.collapsedTerminalWorkspaces).toBe('["w1"]');
  });

  it("opens a session in the workspace whose plus was pressed", async () => {
    const user = userEvent.setup();
    const props = renderTree({ aliases: ["bastion"] });
    await user.click(screen.getByRole("button", { name: "Open a session in sshc dev" }));
    await user.click(within(screen.getByRole("dialog", { name: "New session" })).getByRole("button", { name: /Local shell, localhost/ }));
    expect(props.onOpenShell).toHaveBeenCalledWith("w1");

    await user.click(screen.getByRole("button", { name: "Open a session in Main" }));
    await user.click(within(screen.getByRole("dialog", { name: "New session" })).getByRole("button", { name: /bastion/ }));
    expect(props.onConnect).toHaveBeenCalledWith("bastion", "default");
  });

  it("opens the bottom new session in the selected session's workspace", async () => {
    const user = userEvent.setup();
    const props = renderTree({ selected: "dev-shell" });
    await user.click(screen.getByRole("button", { name: "New session" }));
    await user.click(within(screen.getByRole("dialog", { name: "New session" })).getByRole("button", { name: /Local shell, localhost/ }));
    expect(props.onOpenShell).toHaveBeenCalledWith("w1");
  });

  it("stops offering a new session once the live limit is reached, not counting exited ones", () => {
    renderTree({
      sessions: [session("a", "default"), session("b", "w1")],
      terminalSessions: { maxSessions: 2 },
    });
    expect(screen.getByRole("button", { name: "New session" })).toBeDisabled();
    expect(screen.getByText(/limit of 2 open sessions/)).toBeInTheDocument();
  });

  it("does not count an exited session against the limit", () => {
    renderTree({
      sessions: [session("a", "default"), session("b", "w1", { state: "exited", exited: { code: 0, signal: "", at: "" } })],
      terminalSessions: { maxSessions: 2 },
    });
    expect(screen.getByRole("button", { name: "New session" })).toBeEnabled();
  });

  it("reports a refusal where the action was taken", () => {
    renderTree({ terminalSessions: { problem: "No more sessions can be opened. Close one first." } });
    expect(screen.getByRole("alert")).toHaveTextContent("No more sessions can be opened");
  });

  it("既定のワークスペースのメニューでは、削除を選べない項目として出し、押しても削除の確認を開かない", async () => {
    const user = userEvent.setup();
    renderTree();
    await user.click(screen.getByRole("button", { name: "Workspace actions for Main" }));

    const deleteItem = screen.getByRole("menuitem", { name: "Delete workspace" });
    expect(deleteItem).toHaveAttribute("aria-disabled", "true");
    expect(deleteItem).toHaveAttribute("title", "Built-in workspaces cannot be deleted.");
    await user.click(deleteItem);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("自分で作ったワークスペースを削除すると、セッションの移動先を伝えてから削除する", async () => {
    const user = userEvent.setup();
    const props = renderTree();
    await user.click(screen.getByRole("button", { name: "Workspace actions for sshc dev" }));
    await user.click(screen.getByRole("menuitem", { name: "Delete workspace" }));
    const dialog = screen.getByRole("dialog", { name: "Delete sshc dev?" });
    expect(dialog).toHaveTextContent("Its 1 sessions stay open and move to Main.");
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(props.workspaces.remove).toHaveBeenCalledWith("w1");
  });

  it("ワークスペースの行を右クリックすると、［…］と同じメニューを［…］の横に開く", async () => {
    const user = userEvent.setup();
    renderTree();

    await user.pointer({ keys: "[MouseRight]", target: screen.getByRole("button", { name: /^sshc dev/ }) });

    expect(screen.getByRole("button", { name: "Workspace actions for sshc dev" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("menu", { name: "Workspace actions for sshc dev" })).toBeVisible();
    expect(screen.getByRole("menuitem", { name: "Delete workspace" })).toBeInTheDocument();
  });

  it("creates a workspace from the heading button", async () => {
    const user = userEvent.setup();
    const props = renderTree();
    await user.click(screen.getByRole("button", { name: "Workspace list actions" }));
    expect(screen.queryByRole("menuitem", { name: "New workspace" })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "New workspace" }));
    await user.type(screen.getByRole("textbox", { name: "Workspace name" }), "training");
    await user.click(screen.getByRole("button", { name: "Create" }));
    expect(props.workspaces.create).toHaveBeenCalledWith("training");
  });

  // 上限はsshcエンジンと同じ文字数で数える。絵文字も1文字である。
  it("64文字を超えるワークスペース名は、送らずに理由を欄の下に出し、入力した名前を残す", async () => {
    const user = userEvent.setup();
    const props = renderTree({ workspaces: { create: vi.fn(async () => workspaces[2]!) } });
    await user.click(screen.getByRole("button", { name: "New workspace" }));
    const name = screen.getByRole("textbox", { name: "Workspace name" });
    fireEvent.change(name, { target: { value: "🦆".repeat(65) } });
    await user.click(screen.getByRole("button", { name: "Create" }));

    expect(props.workspaces.create).not.toHaveBeenCalled();
    expect(name).toHaveAccessibleDescription("A name is up to 64 characters.");
    expect(name).toHaveValue("🦆".repeat(65));

    fireEvent.change(name, { target: { value: ` ${"🦆".repeat(64)} ` } });
    await user.click(screen.getByRole("button", { name: "Create" }));
    expect(props.workspaces.create).toHaveBeenCalledWith("🦆".repeat(64));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it.each([
    { taken: "ほかのワークスペースの名前（大文字と小文字だけが違う）", entered: "SSHC Dev" },
    { taken: "組み込みのワークスペースの、画面に出ている名前", entered: "Main" },
    { taken: "組み込みのワークスペースの、ほかの言語の画面の名前", entered: "エージェント" },
  ])("$takenでは作成せず、理由を欄の下に出す", async ({ entered }) => {
    const user = userEvent.setup();
    const props = renderTree();
    await user.click(screen.getByRole("button", { name: "New workspace" }));
    const name = screen.getByRole("textbox", { name: "Workspace name" });
    fireEvent.change(name, { target: { value: entered } });
    await user.click(screen.getByRole("button", { name: "Create" }));

    expect(name).toHaveAccessibleDescription(/A workspace with this name already exists/);
    expect(props.workspaces.create).not.toHaveBeenCalled();
  });

  it("前から重複しているワークスペースの名前は、変えると新しい名前を検査し、変えずに確定すると保存できる", async () => {
    const user = userEvent.setup();
    const shared = { id: "w2", name: "sshc dev", hidden: false, builtIn: false };
    const props = renderTree({ workspaces: { workspaces: [...workspaces, shared] } });
    await user.click(screen.getAllByRole("button", { name: "Workspace actions for sshc dev" })[1]!);
    await user.click(screen.getByRole("menuitem", { name: "Rename workspace" }));
    const name = screen.getByRole("textbox", { name: "Workspace name" });

    fireEvent.change(name, { target: { value: "Sshc dev" } });
    await user.click(screen.getByRole("button", { name: "Rename" }));
    expect(name).toHaveAccessibleDescription(/A workspace with this name already exists/);
    expect(props.workspaces.update).not.toHaveBeenCalled();

    fireEvent.change(name, { target: { value: "sshc dev" } });
    await user.click(screen.getByRole("button", { name: "Rename" }));
    expect(props.workspaces.update).toHaveBeenCalledWith("w2", { name: "sshc dev" });
  });

  it("組み込みのワークスペースには、自分のもとの名前を付けられ、空にしてもとの名前に戻せる", async () => {
    const user = userEvent.setup();
    const renamed = { ...workspaces[0]!, name: "Operations" };
    for (const entered of ["Main", ""]) {
      const props = renderTree({ workspaces: { workspaces: [renamed, ...workspaces.slice(1)] } });
      await user.click(screen.getByRole("button", { name: "Workspace actions for Operations" }));
      await user.click(screen.getByRole("menuitem", { name: "Rename workspace" }));
      fireEvent.change(screen.getByRole("textbox", { name: "Workspace name" }), { target: { value: entered } });
      await user.click(screen.getByRole("button", { name: "Rename" }));

      expect(props.workspaces.update).toHaveBeenCalledWith("default", { name: entered });
      cleanup();
    }
  });

  it.each([
    { action: "作成", open: async () => userEvent.click(screen.getByRole("button", { name: "New workspace" })), confirm: "Create" },
    { action: "名前の変更", open: async () => {
      await userEvent.click(screen.getByRole("button", { name: "Workspace actions for sshc dev" }));
      await userEvent.click(screen.getByRole("menuitem", { name: "Rename workspace" }));
    }, confirm: "Rename" },
  ])("ワークスペースの$actionを断られると、ダイアログを開いたまま理由を1か所に出し、入力した名前を残す", async ({ open, confirm }) => {
    const refused = "That name cannot be used.";
    const refuse = () => props.rerenderWith({ workspaces: { ...props.workspaces, problem: refused } });
    const props = renderTree({ workspaces: {
      create: vi.fn(async () => { refuse(); return null; }),
      update: vi.fn(async () => { refuse(); return false; }),
    } });
    await open();
    const name = screen.getByRole("textbox", { name: "Workspace name" });
    fireEvent.change(name, { target: { value: "lab" } });
    await userEvent.click(screen.getByRole("button", { name: confirm }));

    expect(within(screen.getByRole("dialog")).getByText(refused)).toBeVisible();
    expect(screen.getAllByText(refused)).toHaveLength(1);
    expect(name).toHaveValue("lab");

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(props.workspaces.dismissProblem).toHaveBeenCalled();
  });

  it("disables workspace creation when the workspace limit is reached", () => {
    renderTree({ workspaces: { maxWorkspaces: workspaces.length } });
    expect(screen.getByRole("button", { name: "New workspace" })).toBeDisabled();
  });

  it("moves a session dropped on another workspace to the end of it", () => {
    const sessions = [session("main-shell", "default"), session("dev-shell", "w1"), session("other-shell", "default")];
    const props = renderTree({ sessions });
    const dataTransfer = dragData();
    fireEvent.dragStart(sessionRow("main-shell"), { dataTransfer });
    const target = screen.getByRole("button", { name: /^sshc dev/ }).parentElement!;
    fireEvent.dragOver(target, { dataTransfer });
    fireEvent.drop(target, { dataTransfer });

    expect(props.terminalSessions.moveSession).toHaveBeenCalledWith("main-shell", { workspaceId: "w1", beforeId: null });
  });

  // The browser asks the element under the pointer at dragenter, and a drop right after crossing into it depends on the answer.
  it("takes a dragged session as soon as the pointer enters a workspace or a session row", () => {
    renderTree({ sessions: [session("main-shell", "default"), session("dev-shell", "w1")] });
    const dataTransfer = dragData();
    fireEvent.dragStart(sessionRow("main-shell"), { dataTransfer });

    expect(fireEvent.dragEnter(screen.getByRole("button", { name: /^sshc dev/ }).parentElement!, { dataTransfer })).toBe(false);
    expect(fireEvent.dragEnter(sessionRow("dev-shell"), { dataTransfer })).toBe(false);
  });

  it("moves a session dropped on a session of another workspace before it", () => {
    const sessions = [session("main-shell", "default"), session("dev-a", "w1"), session("dev-b", "w1")];
    const props = renderTree({ sessions });
    const dataTransfer = dragData();
    fireEvent.dragStart(sessionRow("main-shell"), { dataTransfer });
    fireEvent.dragOver(sessionRow("dev-b"), { dataTransfer });
    fireEvent.drop(sessionRow("dev-b"), { dataTransfer });

    expect(props.terminalSessions.moveSession).toHaveBeenCalledWith("main-shell", { workspaceId: "w1", beforeId: "dev-b" });
  });

  it("puts a session dropped on another session of its own workspace before it, once", () => {
    const sessions = [session("first", "default"), session("second", "default")];
    const props = renderTree({ sessions });
    const dataTransfer = dragData();
    fireEvent.dragStart(sessionRow("second"), { dataTransfer });
    fireEvent.dragOver(sessionRow("first"), { dataTransfer });
    fireEvent.drop(sessionRow("first"), { dataTransfer });
    const ownRow = screen.getByRole("button", { name: /^Main/ }).parentElement!;
    fireEvent.drop(ownRow, { dataTransfer });

    expect(props.terminalSessions.moveSession).toHaveBeenCalledTimes(1);
    expect(props.terminalSessions.moveSession).toHaveBeenCalledWith("second", { workspaceId: "default", beforeId: "first" });
  });

  // ターミナルの見出しと Split views の行は、木の外からつかみ、何をつかんだかを共有の状態で伝える。
  it("moves a session held outside the tree to the end of the workspace it is dropped on", () => {
    const props = renderTree({ sessions: [session("main-shell", "default"), session("dev-shell", "w1")] });
    const dataTransfer = dragData();
    dataTransfer.setData(sessionDragMimeType, "main-shell");
    act(() => holdSession({ sessionId: "main-shell", fromSplit: true }));
    const target = workspaceRow("sshc dev");
    expect(fireEvent.dragOver(target, { dataTransfer })).toBe(false);
    fireEvent.drop(target, { dataTransfer });

    expect(props.terminalSessions.moveSession).toHaveBeenCalledWith("main-shell", { workspaceId: "w1", beforeId: null });
  });

  it("puts a session held outside the tree before the session it is dropped on", () => {
    const props = renderTree({ sessions: [session("main-shell", "default"), session("dev-a", "w1"), session("dev-b", "w1")] });
    const dataTransfer = dragData();
    dataTransfer.setData(sessionDragMimeType, "main-shell");
    act(() => holdSession({ sessionId: "main-shell", fromSplit: false }));
    fireEvent.dragOver(sessionRow("dev-b"), { dataTransfer });
    fireEvent.drop(sessionRow("dev-b"), { dataTransfer });

    expect(props.terminalSessions.moveSession).toHaveBeenCalledWith("main-shell", { workspaceId: "w1", beforeId: "dev-b" });
  });

  it("takes a held session of a workspace the tree does not show", () => {
    const props = renderTree();
    const dataTransfer = dragData();
    dataTransfer.setData(sessionDragMimeType, "agent-shell");
    act(() => holdSession({ sessionId: "agent-shell", fromSplit: false }));
    const target = workspaceRow("sshc dev");
    expect(fireEvent.dragOver(target, { dataTransfer })).toBe(false);
    fireEvent.drop(target, { dataTransfer });

    expect(props.terminalSessions.moveSession).toHaveBeenCalledWith("agent-shell", { workspaceId: "w1", beforeId: null });
  });

  it("holds a row's session as taken from the tree while the row is dragged", () => {
    renderTree({ sessions: [session("main-shell", "default"), session("dev-shell", "w1")] });
    const held = renderHook(() => useHeldSession());
    fireEvent.dragStart(sessionRow("main-shell"), { dataTransfer: dragData() });

    expect(held.result.current).toEqual({ sessionId: "main-shell", fromSplit: false });
  });

  it("PCでマウスを使うとき、ワークスペースのメニューに上下の移動を出さない（ドラッグで並べ替える）", async () => {
    const user = userEvent.setup();
    renderTree();
    await user.click(screen.getByRole("button", { name: "Workspace actions for sshc dev" }));

    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Rename workspace", "Hide", "Send a command…", "Delete workspace"]);
  });

  it("moves a workspace up and down its menu over the shown workspaces, stepping over hidden ones", async () => {
    showTouchScreen();
    const user = userEvent.setup();
    const props = renderTree();
    await user.click(screen.getByRole("button", { name: "Workspace actions for Main" }));
    expect(screen.getByRole("menuitem", { name: "Move up" })).toBeDisabled();
    await user.click(screen.getByRole("menuitem", { name: "Move down" }));
    expect(props.workspaces.move).toHaveBeenLastCalledWith("default", null);

    await user.click(screen.getByRole("button", { name: "Workspace actions for sshc dev" }));
    expect(screen.getByRole("menuitem", { name: "Move down" })).toBeDisabled();
    await user.click(screen.getByRole("menuitem", { name: "Move up" }));
    expect(props.workspaces.move).toHaveBeenLastCalledWith("w1", "default");
  });

  it("moves a workspace dropped on the upper half of another before it and on the lower half after it", () => {
    const props = renderTree();
    const dataTransfer = dragData();
    fireEvent.dragStart(workspaceRow("sshc dev"), { dataTransfer });
    expect(fireEvent.dragEnter(workspaceItem("Main"), { dataTransfer })).toBe(false);
    dragAt("dragOver", workspaceItem("Main"), { clientY: 10, dataTransfer });
    dragAt("drop", workspaceItem("Main"), { clientY: 10, dataTransfer });
    expect(props.workspaces.move).toHaveBeenLastCalledWith("w1", "default");

    fireEvent.dragStart(workspaceRow("Main"), { dataTransfer });
    dragAt("drop", workspaceItem("sshc dev"), { clientY: 90, dataTransfer });
    expect(props.workspaces.move).toHaveBeenLastCalledWith("default", null);
  });

  it("takes a workspace dropped on a session for the session's workspace, leaving the sessions alone", () => {
    const props = renderTree();
    const dataTransfer = dragData();
    fireEvent.dragStart(workspaceRow("sshc dev"), { dataTransfer });
    workspaceItem("Main");
    dragAt("dragOver", sessionRow("main-shell"), { clientY: 10, dataTransfer });
    dragAt("drop", sessionRow("main-shell"), { clientY: 10, dataTransfer });

    expect(props.workspaces.move).toHaveBeenCalledWith("w1", "default");
    expect(props.terminalSessions.moveSession).not.toHaveBeenCalled();
  });

  it("does not move a workspace dropped on itself", () => {
    const props = renderTree();
    const dataTransfer = dragData();
    fireEvent.dragStart(workspaceRow("sshc dev"), { dataTransfer });
    dragAt("drop", workspaceItem("sshc dev"), { clientY: 10, dataTransfer });
    expect(props.workspaces.move).not.toHaveBeenCalled();
  });

  describe("closing a session", () => {
    function closing(): SessionClosing {
      return { closeSession: vi.fn(), closeAll: vi.fn(async () => undefined), motionOf: () => undefined };
    }
    const claudeWorking = session("mirage", "default", { programStatus: { state: "working", app: "claude-code", message: "Editing files", version: 2, changedAt: "2026-12-08T09:00:00Z" } });

    it("asks before closing a session where nothing runs, and closes it once the person has confirmed", async () => {
      const sessionClosing = closing();
      renderTree({ sessions: [session("pelican", "default")], closing: sessionClosing });
      await userEvent.click(screen.getByRole("button", { name: "Close pelican" }));
      const dialog = screen.getByRole("dialog", { name: "Close pelican on localhost?" });
      expect(sessionClosing.closeSession).not.toHaveBeenCalled();

      await userEvent.click(within(dialog).getByRole("button", { name: "Close" }));
      expect(sessionClosing.closeSession).toHaveBeenCalledWith("pelican");
    });

    it("asks first, naming the program and what it is doing, when a program is working in it", async () => {
      const sessionClosing = closing();
      renderTree({ sessions: [claudeWorking], closing: sessionClosing });
      await userEvent.click(screen.getByRole("button", { name: "Close mirage" }));
      const dialog = screen.getByRole("dialog", { name: "Close mirage on localhost?" });
      expect(dialog).toHaveTextContent("Claude Code");
      expect(dialog).toHaveTextContent("Working · Editing files");
      expect(sessionClosing.closeSession).not.toHaveBeenCalled();

      await userEvent.click(within(dialog).getByRole("button", { name: "Close" }));
      expect(sessionClosing.closeSession).toHaveBeenCalledWith("mirage");
    });

    it("asks first about an unread notification", async () => {
      renderTree({ sessions: [session("dunlin", "default")], unread: new Set(["dunlin"]), closing: closing() });
      await userEvent.click(screen.getByRole("button", { name: "Close dunlin" }));
      expect(screen.getByRole("dialog", { name: "Close dunlin on localhost?" })).toHaveTextContent("It has an unread notification.");
    });

    it("does not close a working session on a double tap of its ×", async () => {
      const sessionClosing = closing();
      renderTree({ sessions: [claudeWorking], closing: sessionClosing });
      await userEvent.dblClick(screen.getByRole("button", { name: "Close mirage" }));
      expect(sessionClosing.closeSession).not.toHaveBeenCalled();
    });

    it("puts the keyboard on the side that loses nothing, and keeps the session when the question is dismissed", async () => {
      const sessionClosing = closing();
      renderTree({ sessions: [claudeWorking], closing: sessionClosing });
      await userEvent.click(screen.getByRole("button", { name: "Close mirage" }));
      expect(screen.getByRole("button", { name: "Keep it open" })).toHaveFocus();
      await userEvent.keyboard("{Enter}");
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(sessionClosing.closeSession).not.toHaveBeenCalled();
    });

    it("closes a session that has ended without asking", async () => {
      const sessionClosing = closing();
      const ended = session("dunlin", "default", { state: "exited", exited: { code: 255, signal: "", at: "2026-12-08T09:02:01Z" } });
      renderTree({ sessions: [ended], unread: new Set(["dunlin"]), closing: sessionClosing });
      await userEvent.click(screen.getByRole("button", { name: "Close dunlin" }));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(sessionClosing.closeSession).toHaveBeenCalledWith("dunlin");
    });

    it("closes without asking when Shift is held, even while a program works", async () => {
      const sessionClosing = closing();
      renderTree({ sessions: [claudeWorking], closing: sessionClosing });
      fireEvent.click(screen.getByRole("button", { name: "Close mirage" }), { shiftKey: true });
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(sessionClosing.closeSession).toHaveBeenCalledWith("mirage");
    });
  });
});
