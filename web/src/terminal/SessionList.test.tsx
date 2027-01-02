import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SessionList } from "./SessionList";
import type { TerminalSession } from "../api/terminalSessions";
import type { SplitGroup } from "../splitView/splitGroups";
import { fixTouchModeTo, resetMouseDesktopForTests, showPhoneLayout, showTouchScreen } from "../testing/mouseDesktop";

const live: TerminalSession = {
  id: "a", kind: "ssh", workspaceId: "default", alias: "bastion", title: "bastion", startedAt: "2026-08-13T09:00:00Z", state: "connected", problem: "",
};
const shell: TerminalSession = {
  id: "b", kind: "shell", workspaceId: "default", title: "zsh", startedAt: "2026-08-13T09:01:00Z", state: "connected", problem: "",
};
const dead: TerminalSession = {
  id: "c", kind: "ssh", workspaceId: "default", alias: "db-primary", title: "db-primary", startedAt: "2026-08-13T09:02:00Z", state: "exited", problem: "",
  exited: { code: 255, signal: "", at: "2026-08-13T09:02:01Z" },
};

function renderList(overrides: Partial<Parameters<typeof SessionList>[0]> = {}) {
  const props = {
    sessions: [live, shell, dead],
    selected: null,
    atSessionLimit: false,
    busy: false,
    onSelect: vi.fn(),
    onClose: vi.fn(),
    onRename: vi.fn(async () => true),
    onUnpinTitle: vi.fn(async () => true),
    onDuplicate: vi.fn(),
    moveTargets: [{ id: "default", label: "Main" }, { id: "w1", label: "sshc dev" }],
    onMoveToWorkspace: vi.fn(),
    heldSessionId: null,
    onHoldSession: vi.fn(),
    onMove: vi.fn(),
    ...overrides,
  };
  const { rerender } = render(<SessionList {...props} />);
  return { ...props, rerender };
}

// openRowMenu は、行を右クリックしてメニューを開く。マウスで操作する PC の画面（既定）の行には［…］が無く、右クリックが入口である。
async function openRowMenu(user: UserEvent, title: string) {
  await user.pointer({ keys: "[MouseRight]", target: screen.getByRole("button", { name: title }) });
}

// splitOfTwo は、a と b のセッションを横に並べた分割表示である。
const splitOfTwo: SplitGroup = {
  number: 1,
  view: { root: { direction: "horizontal", ratio: 50, first: { sessionId: "a" }, second: { sessionId: "b" } }, activeSessionId: "a", focusMode: false, focusRevision: 0 },
};

// rowMenuItems は、分割表示の中にある bastion の行のメニューを開き、項目の名前を上から順に返す。
async function rowMenuItems(user: UserEvent): Promise<(string | null)[]> {
  renderList({ splitGroupBySession: new Map([["a", splitOfTwo]]), onSplitSession: vi.fn(), onRemoveSessionFromSplit: vi.fn() });
  await openRowMenu(user, "bastion");
  return screen.getAllByRole("menuitem").map((item) => item.textContent);
}

// draggedActions は、マウスならドラッグでできる操作である。
const draggedActions = ["Show in split view on the right", "Show in split view below", "Remove from split view", "Move up", "Move down", "sshc dev"];

afterEach(resetMouseDesktopForTests);

describe("SessionList", () => {
  it("PCでは行に［…］の代わりに［複製］を出し、押すと同じ所へもう1つ開く", async () => {
    const user = userEvent.setup();
    const props = renderList();

    expect(screen.queryByRole("button", { name: "Actions for bastion" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Duplicate bastion" }));

    expect(props.onDuplicate).toHaveBeenCalledExactlyOnceWith("a");
  });

  it("セッションの数が上限のときは、［複製］を押せない", () => {
    renderList({ atSessionLimit: true });

    expect(screen.getByRole("button", { name: "Duplicate bastion" })).toBeDisabled();
  });

  it("PCでは、右クリックした点に行のメニューを開く", () => {
    renderList();

    fireEvent.contextMenu(screen.getByRole("button", { name: "zsh" }), { clientX: 120, clientY: 80 });

    const menu = screen.getByRole("menu", { name: "Actions for zsh" });
    expect(menu.style.left).toBe("120px");
    expect(menu.style.top).toBe("80px");
  });

  it("スマホの組み方では、マウスに固定していても行に［…］を出す", () => {
    showPhoneLayout();
    fixTouchModeTo("mouse");
    renderList();

    expect(screen.getByRole("button", { name: "Actions for bastion" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Duplicate bastion" })).not.toBeInTheDocument();
  });

  it("マウスに固定すると、自動判定がタッチのPCでも［…］の代わりに［複製］を出す", () => {
    showTouchScreen();
    fixTouchModeTo("mouse");
    renderList();

    expect(screen.getByRole("button", { name: "Duplicate bastion" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Actions for bastion" })).not.toBeInTheDocument();
  });

  it("offers every other workspace to move a session to", async () => {
    showTouchScreen();
    const user = userEvent.setup();
    const props = renderList({ sessions: [live] });
    await openRowMenu(user, "bastion");
    const menu = screen.getByRole("menu");
    expect(within(menu).queryByRole("menuitem", { name: "Main" })).not.toBeInTheDocument();
    await user.click(within(menu).getByRole("menuitem", { name: "sshc dev" }));
    expect(props.onMoveToWorkspace).toHaveBeenCalledWith("a", "w1");
  });

  it("接続を待っている行は、作業中の行と同じ形の変わる印を、注意の色で出す", () => {
    renderList({ sessions: [{ ...live, state: "connecting" as const }, shell], selected: shell.id });

    const mark = screen.getByRole("button", { name: "bastion" }).querySelector<HTMLElement>("[data-connection]");
    expect(mark).toHaveClass("sshc-working-mark");
    expect(mark).toHaveClass("text-notice-ink");
  });

  it("draws a session's program progress as a ring filled that far in place of its dot, and says the percent to screen readers", () => {
    const background = { ...live, programProgress: { state: "normal" as const, percent: 40 } };
    renderList({ sessions: [background, shell], selected: shell.id });

    const ring = screen.getByRole("button", { name: "bastion" }).querySelector<HTMLElement>("[data-program-progress]");
    expect(ring).toHaveAttribute("data-program-progress", "normal");
    expect(ring).toHaveClass("text-accent");
    expect(ring?.style.getPropertyValue("--sshc-progress")).toBe("40%");
    expect(screen.getByRole("button", { name: "bastion" })).toHaveAccessibleDescription("connected · Program progress 40%");
    expect(screen.getByRole("button", { name: "zsh" }).querySelector("[data-program-progress]")).toBeNull();
  });

  it.each([
    ["error", "Program progress (error) 60%", "text-danger"],
    ["paused", "Program progress (paused) 60%", "text-notice-ink"],
  ] as const)("draws %s program progress in its color and names it", (state, description, color) => {
    renderList({ sessions: [{ ...live, programProgress: { state, percent: 60 } }] });

    expect(screen.getByRole("button", { name: "bastion" }).querySelector("[data-program-progress]")).toHaveClass(color);
    expect(screen.getByRole("button", { name: "bastion" })).toHaveAccessibleDescription(`connected · ${description}`);
  });

  it("shows the working mark for progress of unknown length without claiming a percentage", () => {
    renderList({ sessions: [{ ...live, programProgress: { state: "indeterminate" as const } }] });

    const mark = screen.getByRole("button", { name: "bastion" }).querySelector("[data-program-progress]");
    expect(mark).toHaveAttribute("data-program-progress", "indeterminate");
    expect(mark).toHaveClass("sshc-working-mark");
    expect(screen.getByRole("button", { name: "bastion" })).toHaveAccessibleDescription("connected · Program progress");
  });

  it("keeps a program status that needs the person ahead of the progress ring, and the ring ahead of the working spinner", () => {
    const progress = { state: "normal" as const, percent: 40 };
    renderList({
      sessions: [
        { ...live, programProgress: progress, programStatus: { state: "blocked", kind: "permission", version: 2, changedAt: "2026-12-08T09:00:00Z" } },
        { ...shell, programProgress: progress, programStatus: { state: "working", version: 1, changedAt: "2026-12-08T09:00:00Z" } },
      ],
    });

    const asking = screen.getByRole("button", { name: "bastion" });
    expect(asking.querySelector("[data-program-status]")).toHaveAttribute("data-program-status", "blocked");
    expect(asking.querySelector("[data-program-progress]")).toBeNull();
    expect(asking).toHaveAccessibleDescription("Needs permission · Program progress 40%");
    const working = screen.getByRole("button", { name: "zsh" });
    expect(working.querySelector("[data-program-progress]")).toHaveAttribute("data-program-progress", "normal");
    expect(working.querySelector("[data-program-status]")).toBeNull();
  });

  it("shows the connection state instead of program progress while a session reconnects", () => {
    renderList({ sessions: [{ ...live, state: "reconnecting", programProgress: { state: "normal" as const, percent: 40 } }] });

    const row = screen.getByRole("button", { name: "bastion" });
    expect(row.querySelector("[data-program-progress]")).toBeNull();
    expect(row).not.toHaveAccessibleDescription(/Program progress/u);
  });

  it("says in a word that a session did not open and keeps the reason for the tooltip", () => {
    renderList({ sessions: [{ ...live, state: "exited", problem: "connect_failed" }] });

    const line = screen.getByText("Could not open", { selector: "[data-session-status-text]" });
    expect(line).toBeVisible();
    expect(line).toHaveAttribute("title", expect.stringMatching(/^The connection could not be established\./u));
  });

  it.each([
    ["reconnect_exhausted", "Disconnected, could not reconnect"],
    ["reconnect_stopped", "Disconnected, reconnect stopped"],
    ["connect_refused", "Connection refused"],
    ["connect_timed_out", "No answer"],
    ["connect_host_not_found", "Name not found"],
    ["connect_no_network", "Name or network failure"],
    ["connect_closed", "Closed by the other side"],
    ["connect_closed_before_greeting", "No SSH answer"],
    ["connect_forwarding_prohibited", "Jump host refused forwarding"],
    ["host_key_changed", "Host key changed"],
    ["authentication_rejected", "Authentication failed"],
  ])("says why a session ended with %s in a few words", (problem, words) => {
    renderList({ sessions: [{ ...live, state: "exited", problem }] });
    expect(screen.getByText(words, { selector: "[data-session-status-text]" })).toBeVisible();
  });

  it("puts the dot back when the engine clears program progress", () => {
    const background = { ...live, programProgress: { state: "normal" as const, percent: 0 } };
    const { rerender, ...props } = renderList({ sessions: [background] });
    expect(screen.getByRole("button", { name: "bastion" }).querySelector("[data-program-progress]")).not.toBeNull();

    rerender(<SessionList {...props} sessions={[live]} />);
    expect(screen.getByRole("button", { name: "bastion" }).querySelector("[data-program-progress]")).toBeNull();
    expect(screen.getByRole("button", { name: "bastion" })).toHaveAccessibleDescription("connected");
  });

  it("keeps every session in one flat list, with the destination on a connected row and the state in words otherwise", () => {
    renderList();

    const rows = screen.getAllByRole("listitem");
    expect(rows).toHaveLength(3);
    expect(within(rows[0]!).getByText("bastion", { selector: "[data-session-destination]" })).toBeVisible();
    expect(within(rows[1]!).getByText("localhost", { selector: "[data-session-destination]" })).toBeVisible();
    expect(within(rows[2]!).getByText("exited 255", { selector: "[data-session-status-text]" })).toBeVisible();
    expect(within(rows[2]!).queryByText("db-primary", { selector: "[data-session-destination]" })).toBeNull();
    for (const [name, status] of [["bastion", "connected"], ["zsh", "connected"], ["db-primary", "exited 255"]] as const) {
      expect(screen.getByRole("button", { name })).toHaveAccessibleDescription(status);
    }
  });

  it("puts what the program says it is doing in place of the dot and the destination, until a seen result", () => {
    const { rerender, ...props } = renderList({
      sessions: [
        { ...live, programStatus: { state: "blocked", kind: "permission", message: "Run rm -rf build?", version: 2, changedAt: "2026-12-08T09:00:00Z" } },
        { ...shell, programStatus: { state: "done", message: "Docs built", version: 4, changedAt: "2026-12-08T09:00:00Z" } },
        { ...dead, programStatus: { state: "working", version: 1, changedAt: "2026-12-08T09:00:00Z" } },
      ],
    });
    expect(screen.getByRole("button", { name: "bastion" })).toHaveAccessibleDescription("Needs permission · Run rm -rf build?");
    expect(screen.getByRole("button", { name: "bastion" }).querySelector("[data-program-status-text]")).toHaveClass("text-notice-ink");
    expect(screen.getByRole("button", { name: "zsh" })).toHaveAccessibleDescription("Done · Docs built");
    expect(screen.getByRole("button", { name: "zsh" }).querySelector("[data-program-status]")).toHaveAttribute("data-program-status", "done");
    // An ended session says how it ended, whatever its program last said.
    expect(screen.getByRole("button", { name: "db-primary" })).toHaveAccessibleDescription("exited 255");

    rerender(<SessionList {...props} seenProgramStatus={new Map([["b", 4]])} />);
    expect(screen.getByRole("button", { name: "zsh" })).toHaveAccessibleDescription("connected");
    expect(screen.getByRole("button", { name: "zsh" }).querySelector("[data-program-status]")).toBeNull();
  });

  it("shows unread terminal notifications without changing the session order", () => {
    const asking = { ...live, lastNotification: { title: "", body: "Claude needs your permission to use Bash", occurredAt: "2026-08-13T09:03:00Z" } };
    renderList({ sessions: [asking, shell, dead], unreadBySession: new Set(["b", "a"]) });

    const rows = screen.getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("bastion");
    expect(rows[1]).toHaveTextContent("zsh");
    expect(within(rows[0]!).getByText("Claude needs your permission to use Bash")).toBeVisible();
    expect(screen.getByRole("button", { name: "bastion" })).toHaveAccessibleDescription("connected · Unread notification");
    expect(screen.getByRole("button", { name: "zsh" })).toHaveAccessibleDescription("connected · Unread notification");
    expect(screen.getByRole("button", { name: "db-primary" })).toHaveAccessibleDescription("exited 255");
  });

  it("says what the program sent when the notification has a title and a body, and something when it has neither", () => {
    const titled = { ...live, lastNotification: { title: "Codex", body: "Approval requested", occurredAt: "2026-08-13T09:03:00Z" } };
    const empty = { ...shell, lastNotification: { title: "", body: "", occurredAt: "2026-08-13T09:03:00Z" } };
    renderList({ sessions: [titled, empty], unreadBySession: new Set(["a", "b"]) });

    const rows = screen.getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent(/Codex\s+Approval requested/);
    expect(rows[1]).toHaveTextContent("A program in this terminal sent a notification.");
  });

  it("names the ProxyJump hop and authentication phase while connecting", () => {
    renderList({ sessions: [{
      ...live,
      state: "connecting",
      progress: {
        phase: "authenticating", alias: "mesa-jumphost", hostName: "192.0.2.10",
        user: "ops", hop: 1, hops: 2,
      },
    }] });

    expect(screen.getByText("authenticating with mesa-jumphost · 1/2", { selector: "[data-session-status-text]" })).toBeVisible();
  });

  it("つなぎ先そのものを待つあいだは、すぐ上の名前をくり返さずに段階を言い、ツールチップで全文を言う", () => {
    renderList({ sessions: [{
      ...live,
      state: "connecting",
      presentation: { displayTitle: live.alias!, titleSource: "connection", titlePinned: false },
      progress: { phase: "host_key", alias: live.alias!, hostName: "192.0.2.10", user: "ops", hop: 1, hops: 1 },
    }] });

    const status = screen.getByText("checking the host key", { selector: "[data-session-status-text]" });
    expect(status).toHaveAttribute("title", `checking the host key for ${live.alias!}`);
  });

  it("selects a session from anywhere in its main row content", async () => {
    const props = renderList();
    const detail = screen.getByText("bastion", { selector: "[data-session-destination]" });

    await userEvent.click(detail);

    expect(props.onSelect).toHaveBeenCalledWith(live.id);
    expect(detail.closest("button")).toHaveAttribute("aria-label", live.title);
  });

  it("offers taking a session out of its split only for a session in one", async () => {
    showTouchScreen();
    const user = userEvent.setup();
    const onRemoveSessionFromSplit = vi.fn();
    renderList({ splitGroupBySession: new Map([["a", splitOfTwo], ["b", splitOfTwo]]), onRemoveSessionFromSplit });

    await openRowMenu(user, "bastion");
    await user.click(screen.getByRole("menuitem", { name: "Remove from split view" }));
    expect(onRemoveSessionFromSplit).toHaveBeenCalledExactlyOnceWith("a");

    await openRowMenu(user, "db-primary");
    expect(screen.queryByRole("menuitem", { name: "Remove from split view" })).not.toBeInTheDocument();
  });

  it("renames a session in place and leaves its destination alone", async () => {
    const user = userEvent.setup();
    const props = renderList();

    await openRowMenu(user, "bastion");
    await user.click(screen.getByRole("menuitem", { name: "Rename" }));
    const field = screen.getByRole("textbox", { name: "New name for bastion" });
    await user.clear(field);
    await user.type(field, "prod bastion{Enter}");

    expect(props.onRename).toHaveBeenCalledWith("a", "prod bastion");
  });

  it("starts renaming with the whole name selected, so that typing replaces it", async () => {
    const user = userEvent.setup();
    const props = renderList();

    await user.dblClick(screen.getByRole("button", { name: "bastion" }));
    await user.keyboard("prod{Enter}");

    expect(props.onRename).toHaveBeenCalledWith("a", "prod");
  });

  it("renames a session in place when its row is double-clicked", async () => {
    const user = userEvent.setup();
    const props = renderList();

    await user.dblClick(screen.getByRole("button", { name: "bastion" }));
    const field = screen.getByRole("textbox", { name: "New name for bastion" });
    expect(field).toHaveFocus();
    expect(field).toHaveValue("bastion");
    await user.clear(field);
    await user.type(field, "prod bastion{Enter}");

    expect(props.onRename).toHaveBeenCalledWith("a", "prod bastion");
  });

  describe.each([
    { isComposing: true },
    { isComposing: false, keyCode: 229 },
  ])("while the IME reports %j", (composition) => {
    it("keeps the name editable on composition Enter and saves on the next Enter", async () => {
      const user = userEvent.setup();
      const props = renderList();
      await openRowMenu(user, "bastion");
      await user.click(screen.getByRole("menuitem", { name: "Rename" }));
      const field = screen.getByRole("textbox", { name: "New name for bastion" });
      fireEvent.compositionStart(field);
      fireEvent.change(field, { target: { value: "開発サーバ" } });
      fireEvent.keyDown(field, { key: "Enter", ...composition });

      expect(props.onRename).not.toHaveBeenCalled();
      expect(field).toHaveFocus();
      expect(field).toHaveValue("開発サーバ");

      fireEvent.compositionEnd(field);
      await user.keyboard("{Enter}");
      expect(props.onRename).toHaveBeenCalledExactlyOnceWith("a", "開発サーバ");
      expect(field).not.toBeInTheDocument();
    });

    it("keeps renaming open on composition Escape and cancels on the next Escape", async () => {
      const user = userEvent.setup();
      const props = renderList();
      await openRowMenu(user, "bastion");
      await user.click(screen.getByRole("menuitem", { name: "Rename" }));
      const field = screen.getByRole("textbox", { name: "New name for bastion" });
      fireEvent.change(field, { target: { value: "開発サーバ" } });
      fireEvent.keyDown(field, { key: "Escape", ...composition });
      expect(field).toHaveFocus();
      expect(field).toHaveValue("開発サーバ");
      expect(props.onRename).not.toHaveBeenCalled();

      await user.keyboard("{Escape}");
      expect(field).not.toBeInTheDocument();
      expect(props.onRename).not.toHaveBeenCalled();
    });
  });

  it("stops a new name at the 64 characters the engine takes, and says so", async () => {
    const user = userEvent.setup();
    renderList();
    await openRowMenu(user, "bastion");
    await user.click(screen.getByRole("menuitem", { name: "Rename" }));
    const field = screen.getByRole("textbox", { name: "New name for bastion" });
    await user.clear(field);
    fireEvent.change(field, { target: { value: "日".repeat(70) } });

    expect(field).toHaveValue("日".repeat(64));
    expect(screen.getByText("A session name is up to 64 characters.")).toBeVisible();
  });

  it("keeps the field and the name typed, saying why, when the rename fails", async () => {
    const user = userEvent.setup();
    const props = renderList({ onRename: vi.fn(async () => false) });
    await openRowMenu(user, "bastion");
    await user.click(screen.getByRole("menuitem", { name: "Rename" }));
    const field = screen.getByRole("textbox", { name: "New name for bastion" });
    await user.clear(field);
    await user.type(field, "prod bastion{Enter}");

    expect(props.onRename).toHaveBeenCalledWith("a", "prod bastion");
    expect(await screen.findByText("The session could not be renamed.")).toBeVisible();
    expect(field).toBeInTheDocument();
    expect(field).toHaveValue("prod bastion");
    expect(field).toHaveAttribute("aria-invalid", "true");
  });

  it("双方向制御文字のある名前は送らず、欄に残したまま理由を出す", async () => {
    const user = userEvent.setup();
    const props = renderList();
    await openRowMenu(user, "bastion");
    await user.click(screen.getByRole("menuitem", { name: "Rename" }));
    const field = screen.getByRole("textbox", { name: "New name for bastion" });
    fireEvent.change(field, { target: { value: "ops\u202edunlin" } });
    await user.keyboard("{Enter}");

    expect(props.onRename).not.toHaveBeenCalled();
    expect(screen.getByText(/bidirectional control characters/u)).toBeVisible();
    expect(field).toHaveValue("ops\u202edunlin");
    expect(field).toHaveAttribute("aria-invalid", "true");
  });

  it("keeps the old name when a rename is abandoned", async () => {
    const user = userEvent.setup();
    const props = renderList();

    await openRowMenu(user, "bastion");
    await user.click(screen.getByRole("menuitem", { name: "Rename" }));
    await user.type(screen.getByRole("textbox", { name: "New name for bastion" }), "x{Escape}");

    expect(props.onRename).not.toHaveBeenCalled();
  });

  it("opens another session to the same place", async () => {
    const user = userEvent.setup();
    const props = renderList();

    await openRowMenu(user, "bastion");
    await user.click(screen.getByRole("menuitem", { name: "Duplicate session" }));

    expect(props.onDuplicate).toHaveBeenCalledWith("a");
  });

  it("ドラッグできない画面では、メニューから並べ替える", async () => {
    showTouchScreen();
    const user = userEvent.setup();
    const props = renderList();

    await openRowMenu(user, "zsh");
    await user.click(screen.getByRole("menuitem", { name: "Move up" }));

    expect(props.onMove).toHaveBeenCalledWith("b", "a");
  });

  it("moving down to the last place puts the session at the end of its workspace", async () => {
    showTouchScreen();
    const user = userEvent.setup();
    const props = renderList();

    await openRowMenu(user, "zsh");
    await user.click(screen.getByRole("menuitem", { name: "Move down" }));

    expect(props.onMove).toHaveBeenCalledWith("b", null);
  });

  it("offers no move past either end", async () => {
    showTouchScreen();
    const user = userEvent.setup();
    renderList();

    await openRowMenu(user, "bastion");

    expect(screen.getByRole("menuitem", { name: "Move up" })).toBeDisabled();
    expect(screen.getByRole("menuitem", { name: "Move down" })).toBeEnabled();
  });

  describe("PCの大きさでも、タッチで操作する画面では", () => {
    beforeEach(showTouchScreen);

    it("行に［…］を出し、［複製］は出さない", () => {
      renderList();

      expect(screen.getByRole("button", { name: "Actions for bastion" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Duplicate bastion" })).not.toBeInTheDocument();
    });

    it("closes the row menu with Escape and returns focus to its trigger", async () => {
      const user = userEvent.setup();
      renderList();
      const trigger = screen.getByRole("button", { name: "Actions for bastion" });

      await user.click(trigger);
      await user.keyboard("{Escape}");

      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
      expect(trigger).toHaveFocus();
    });

    it("opens the row menu above its button when the window has no room below", async () => {
      const user = userEvent.setup();
      renderList();
      const trigger = screen.getByRole("button", { name: "Actions for db-primary" });
      const menuHeight = 200;
      vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue({ top: window.innerHeight - 40, bottom: window.innerHeight - 20, right: 200 } as DOMRect);
      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
        return (this.getAttribute("role") === "menu" ? { width: 240, height: menuHeight } : { top: 0, bottom: 0, width: 0, height: 0 }) as DOMRect;
      });

      await user.click(trigger);

      const menu = screen.getByRole("menu");
      expect(menu.parentElement).toBe(document.body);
      expect(menu.style.top).toBe(`${window.innerHeight - 40 - menuHeight - 4}px`);
    });
  });

  describe("行のメニューは", () => {
    it("PCでマウスを使うとき、ドラッグでできる操作を出さない", async () => {
      expect(await rowMenuItems(userEvent.setup())).toEqual(["Rename", "Duplicate session"]);
    });

    it("自動判定がタッチの画面では、ドラッグの代わりになる操作も出す", async () => {
      showTouchScreen();
      expect(await rowMenuItems(userEvent.setup())).toEqual(["Rename", "Duplicate session", ...draggedActions]);
    });

    it("タッチに固定すると、マウスの画面でもドラッグの代わりになる操作を出す", async () => {
      fixTouchModeTo("touch");
      expect(await rowMenuItems(userEvent.setup())).toEqual(["Rename", "Duplicate session", ...draggedActions]);
    });

    it("マウスに固定すると、自動判定がタッチの画面でもドラッグでできる操作を出さない", async () => {
      showTouchScreen();
      fixTouchModeTo("mouse");
      expect(await rowMenuItems(userEvent.setup())).toEqual(["Rename", "Duplicate session"]);
    });

    it("スマホの組み方では、マウスに固定していてもドラッグの代わりになる操作を出す", async () => {
      showPhoneLayout();
      fixTouchModeTo("mouse");
      expect(await rowMenuItems(userEvent.setup())).toEqual(["Rename", "Duplicate session", ...draggedActions]);
    });
  });

  it("reports selection and closing separately", async () => {
    const user = userEvent.setup();
    const props = renderList();

    await user.click(screen.getByRole("button", { name: "bastion" }));
    expect(props.onSelect).toHaveBeenCalledWith("a");

    await user.click(screen.getByRole("button", { name: "Close bastion" }));
    expect(props.onClose).toHaveBeenCalledWith(live, false);
  });

  it("asks to close without asking first while Shift is held", () => {
    const props = renderList();

    fireEvent.keyDown(window, { key: "Shift" });
    fireEvent.click(screen.getByRole("button", { name: "Close bastion" }), { shiftKey: true });

    expect(props.onClose).toHaveBeenCalledWith(live, true);
  });

  it("tints connection rows only while Shift is held and clears a missed keyup on blur", () => {
    renderList();
    const row = screen.getByRole("button", { name: "bastion" }).parentElement;

    expect(row).not.toHaveClass("bg-danger/10");
    fireEvent.keyDown(window, { key: "Shift" });
    expect(row).toHaveClass("bg-danger/10");
    fireEvent.keyUp(window, { key: "Shift" });
    expect(row).not.toHaveClass("bg-danger/10");

    fireEvent.keyDown(window, { key: "Shift" });
    fireEvent.blur(window);
    expect(row).not.toHaveClass("bg-danger/10");
  });

  it("shows no list when there is no session", () => {
    renderList({ sessions: [] });

    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("shows the forwards a session has open", () => {
    renderList({
      sessions: [{
        ...live,
        forwards: [
          { id: "pf-1", kind: "local", listen: "127.0.0.1:8080", to: "10.0.0.5:80", problem: "", temporary: false },
          { id: "pf-2", kind: "dynamic", listen: "127.0.0.1:1080", to: "", problem: "", temporary: false },
          { id: "pf-3", kind: "agent", listen: "", to: "", problem: "", temporary: false },
        ],
      }],
    });

    expect(screen.getByText("forwarding 127.0.0.1:8080 → 10.0.0.5:80")).toBeVisible();
    expect(screen.getByText("SOCKS5 proxy on 127.0.0.1:1080")).toBeVisible();
    expect(screen.getByText("forwarding the SSH agent to the remote host")).toBeVisible();
  });

  it("says why a forward could not be opened", () => {
    renderList({
      sessions: [{
        ...live,
        forwards: [
          { id: "pf-1", kind: "local", listen: "127.0.0.1:8080", to: "10.0.0.5:80", problem: "address_in_use", temporary: false },
        ],
      }],
    });

    expect(screen.getByText("The local port is already in use.")).toBeVisible();
    expect(screen.queryByText("address_in_use")).toBeNull();
    expect(screen.queryByText(/forwarding 127/)).toBeNull();
  });
});
