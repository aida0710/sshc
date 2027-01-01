import { createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { currentSettings } from "../settings/settingsStore";
import { captureNavigationBlocker } from "../testing/navigationBlocker";
import { fakeSettingsServer } from "../testing/settingsServer";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { SFTPWorkspace } from "./SFTPWorkspace";
import { localHostAlias } from "./localHost";
import { sftpTransferManager } from "./transferManager";
import { rememberTabsConnectedOnLeaving } from "./tabsConnectedOnLeaving";

const api = vi.hoisted(() => ({
  list: vi.fn(),
  readText: vi.fn(),
  previewFile: vi.fn(),
  listTransfers: vi.fn(),
  downloadConnections: { reserve: () => ({ ready: async () => {}, release: () => {} }), whenFreed: () => {} },
  listLocal: vi.fn(),
  clearFinishedTransfers: vi.fn(),
}));
const clipboard = vi.hoisted(() => ({ writeText: vi.fn(async () => undefined) }));

vi.mock("./api", () => ({ sftpApi: api }));
vi.mock("../ui/clipboard", () => ({ clipboard: { readText: vi.fn(), writeText: clipboard.writeText } }));
vi.mock("../api/recentConnections", () => ({
  recentConnectionsApi: { recentConnections: vi.fn(async () => ({ connections: [] })) },
}));

// The listing that opens a host's SSH connection names the attempt the pane reads its stage from, and can be ended
// when the pane moves on.
const connecting = { attempt: expect.any(String), signal: expect.any(AbortSignal) };
vi.mock("../editor/MonacoEditor", () => ({
  MonacoEditor: ({ value, onChange }: { value: string; onChange: (value: string) => void }) => (
    <textarea
      aria-label="Remote file contents"
      value={value}
      onChange={(event) => onChange(event.currentTarget.value)}
    />
  ),
}));
function getHostButton(scope: HTMLElement = screen.getByRole("tabpanel")): HTMLElement {
  const inlineHost = within(scope).queryByRole("button", { name: "Host" });
  if (inlineHost !== null) return inlineHost;
  const panel = scope.matches('[role="tabpanel"]') ? scope
    : scope.closest('[role="tabpanel"]') ?? scope.querySelector('[role="tabpanel"]:not([hidden])');
  const tabId = panel?.getAttribute("aria-labelledby");
  const strip = tabId === undefined || tabId === null ? null
    : document.getElementById(tabId)?.closest<HTMLElement>("[data-sftp-pane-tabs]");
  if (strip === null || strip === undefined) throw new Error("the selected file tab has no host control");
  return within(strip).getByRole("button", { name: "Host" });
}

// The connection picker names each host, and Local, in the same bold line.
async function chooseConnection(name: string) {
  const label = await within(await screen.findByRole("dialog")).findByText(name, { selector: "span.font-medium" });
  await userEvent.click(label.closest("button")!);
}

async function chooseHost(alias: string, scope: HTMLElement = screen.getByRole("tabpanel")) {
  await userEvent.click(getHostButton(scope));
  await chooseConnection(alias);
}

// "+" asks for the connection and adds the tab only once one is chosen.
async function addTab(connection: string) {
  await userEvent.click(screen.getByRole("button", { name: "New tab" }));
  await chooseConnection(connection);
}

function currentPath(): HTMLElement {
  return within(screen.getByRole("tabpanel")).getByTestId("sftp-current-path");
}

// The remembered layout in the shape the workspace stores it in this machine's state: the panes from
// left to right, each with its tabs and the position of the selected tab.
type StoredPane = {
  tabs: { alias: string; path: string; sortKey?: string; sortDirection?: string; view?: string }[];
  activeIndex?: number;
};

function seedStoredPanes(panes: unknown): void {
  fakeSettingsServer({ state: { facts: {}, interface: { sftpPanes: JSON.stringify(panes) } } });
}

function storedPanes(): StoredPane[] {
  return JSON.parse(currentSettings()?.state.interface?.sftpPanes ?? "[]") as StoredPane[];
}

// tabStrip is the scrolling row around the tabs of the named tablist, which owns them by id and holds no element itself.
function tabStrip(name: string): HTMLElement {
  return screen.getByRole("tablist", { name }).parentElement as HTMLElement;
}

// Adds a tab connected to `connection` and moves it into a new pane on the right.
// Shift+Arrow is the keyboard route to what a drag onto the right half of the pane does.
async function openSecondPane(connection: string): Promise<HTMLElement> {
  await addTab(connection);
  within(tabStrip("Left pane tabs")).getByRole("tab", { selected: true }).focus();
  await userEvent.keyboard("{Shift>}{ArrowRight}{/Shift}");
  return screen.getByLabelText("Second remote pane");
}

// serveNotes は、接続先のフォルダに、テキストの notes.txt を1つ置く。
function serveNotes() {
  const entry = { name: "notes.txt", path: "/remote/notes.txt", type: "file", size: 6, mode: "0644", modifiedAt: "", revision: "rev" };
  api.list.mockResolvedValue({ path: "/remote", entries: [entry] });
  api.readText.mockResolvedValue({ entry, contents: "hello\n", revision: "rev" });
}

// editNotes は、serveNotes の notes.txt をエディタで開き、保存していない変更を加える。
async function editNotes() {
  await userEvent.dblClick(await screen.findByRole("button", { name: "notes.txt" }));
  const details = await screen.findByRole("dialog", { name: "Details for notes.txt" });
  await userEvent.click(within(details).getByRole("button", { name: "Edit file" }));
  await userEvent.type(await screen.findByRole("textbox", { name: "Remote file contents" }), "changed");
  await screen.findByText("Unsaved");
}

describe("SFTP tabs", () => {
  beforeEach(() => {
    fakeSettingsServer();
    vi.clearAllMocks();
    // What an earlier test left connected when it took the section down is not this test's.
    rememberTabsConnectedOnLeaving(null, [], new Set());
    api.list.mockImplementation(async (_alias: string, requestedPath: string) => ({
      path: requestedPath === "" ? "/home/edge" : requestedPath,
      entries: [],
    }));
    api.listTransfers.mockResolvedValue({
      maxConcurrent: 2, clearCompletedAfterSeconds: 0, processingStopped: false,
      largeFileThresholdBytes: 100 << 20, largeFileParallelism: 4, largeFileChunkBytes: 32 << 20, speedLimitBytesPerSecond: 0, autoReconnect: false, maxReconnectAttempts: 0, jobs: [],
    });
  });

  it("opens the shared transfer queue after queuing a deletion", async () => {
    const addRemoteTransfers = vi.spyOn(sftpTransferManager, "addRemoteTransfers").mockResolvedValue(["delete-one"]);
    api.list.mockResolvedValue({
      path: "/home/edge",
      entries: [{ name: "old", path: "/home/edge/old", type: "directory", size: 0, mode: "0755", modifiedAt: "", revision: "old" }],
    });
    render(<SFTPWorkspace title="SFTP" aliases={["edge"]} />);
    await chooseHost("edge");
    const row = await within(screen.getByRole("tabpanel")).findByRole("button", { name: "old" });
    await userEvent.click(row);
    fireEvent.keyDown(row, { key: "Delete" });
    const dialog = await screen.findByRole("dialog", { name: "Delete 1 item from edge?" });
    expect(dialog).toHaveTextContent("Folders and everything inside them will be deleted.");
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(addRemoteTransfers).toHaveBeenCalledWith([
      expect.objectContaining({ sourcePath: "/home/edge/old", targetPath: "/home/edge/old" }),
    ], "delete"));
    expect(screen.getByRole("button", { name: "Collapse Transfer Manager" })).toBeInTheDocument();
    addRemoteTransfers.mockRestore();
  });

  it("keeps each tab on its own host and directory", async () => {
    render(<SFTPWorkspace title="SFTP" aliases={["edge", "mirage"]} />);

    await chooseHost("edge");
    await waitFor(() => expect(currentPath()).toHaveAttribute("data-path", "/home/edge"));

    await addTab("mirage");
    const tabs = screen.getAllByRole("tab");
    expect(tabs).toHaveLength(2);
    expect(tabs[1]).toHaveAttribute("aria-selected", "true");
    // The new tab opens the host chosen for it rather than inheriting the first one.
    expect(getHostButton()).toHaveAttribute("data-value", "mirage");

    await userEvent.click(within(screen.getByRole("tabpanel")).getByRole("button", { name: "Edit path" }));
    const remotePath = within(screen.getByRole("tabpanel")).getByRole("textbox", { name: "Remote path" });
    await userEvent.clear(remotePath);
    await userEvent.type(remotePath, "/srv{Enter}");
    await waitFor(() => expect(api.list).toHaveBeenCalledWith("mirage", "/srv"));

    await userEvent.click(screen.getAllByRole("tab")[0]!);
    expect(currentPath()).toHaveAttribute("data-path", "/home/edge");
    expect(getHostButton()).toHaveAttribute("data-value", "edge");
  });

  it("names a tab after its host and directory and closes it again", async () => {
    render(<SFTPWorkspace title="SFTP" aliases={["edge", "mirage"]} />);
    expect(screen.getByRole("tab", { name: "New tab" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /Close the/ })).not.toBeInTheDocument();

    await chooseHost("edge");
    await waitFor(() => expect(screen.getByRole("tab", { name: "edge:edge" })).toBeVisible());

    await addTab("mirage");
    expect(await screen.findByRole("tab", { name: "mirage:edge" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByRole("tab")).toHaveLength(2);

    fireEvent.click(screen.getByRole("button", { name: "Close the mirage:edge tab" }), { shiftKey: true });
    const remaining = screen.getAllByRole("tab");
    expect(remaining).toHaveLength(1);
    expect(remaining[0]).toHaveAccessibleName("edge:edge");
  });

  it("closes the last tab that has a connection, back to the choice of a connection", async () => {
    render(<SFTPWorkspace title="SFTP" aliases={["edge"]} />);
    await chooseHost("edge");
    await waitFor(() => expect(screen.getByRole("tab", { name: "edge:edge" })).toBeVisible());

    fireEvent.click(screen.getByRole("button", { name: "Close the edge:edge tab" }), { shiftKey: true });

    const remaining = screen.getAllByRole("tab");
    expect(remaining).toHaveLength(1);
    expect(remaining[0]).toHaveAccessibleName("New tab");
    expect(within(screen.getByRole("tabpanel")).getByRole("button", { name: "Choose a connection" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /Close the/ })).not.toBeInTheDocument();
  });

  it("asks for the connection before adding a tab and adds none when the picker is dismissed", async () => {
    render(<SFTPWorkspace title="SFTP" aliases={["edge"]} />);

    await userEvent.click(screen.getByRole("button", { name: "New tab" }));
    expect(await screen.findByRole("dialog", { name: "Choose a connection" })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.getAllByRole("tab")).toHaveLength(1);

    await addTab("edge");
    expect(screen.getAllByRole("tab")).toHaveLength(2);
    // Choosing the host is the request to connect; there is no separate Connect step.
    await waitFor(() => expect(api.list).toHaveBeenCalledWith("edge", "", connecting));
    expect(await screen.findByRole("tab", { name: "edge:edge" })).toHaveAttribute("aria-selected", "true");
  });

  it("opens the connection picker from a tab that has no host yet", async () => {
    render(<SFTPWorkspace title="SFTP" aliases={["edge"]} />);

    await userEvent.click(within(screen.getByRole("tabpanel")).getByRole("button", { name: "Choose a connection" }));
    await chooseConnection("edge");
    expect(await screen.findByRole("tab", { name: "edge:edge" })).toBeVisible();
    expect(screen.getAllByRole("tab")).toHaveLength(1);
  });

  it("shows no path band in a tab that has no host yet, and shows it once one is chosen", async () => {
    render(<SFTPWorkspace title="SFTP" aliases={["edge"]} />);

    const pane = screen.getByRole("tabpanel");
    expect(within(pane).queryByRole("button", { name: "Back" })).toBeNull();
    expect(within(pane).queryByRole("button", { name: "Edit path" })).toBeNull();
    expect(within(pane).queryByRole("button", { name: "Folder actions" })).toBeNull();

    await userEvent.click(within(pane).getByRole("button", { name: "Choose a connection" }));
    await chooseConnection("edge");
    expect(await within(screen.getByRole("tabpanel")).findByRole("button", { name: "Back" })).toBeInTheDocument();
  });

  it("asks before closing a tab that holds an SSH connection", async () => {
    render(<SFTPWorkspace title="SFTP" aliases={["edge", "mirage"]} />);
    await chooseHost("edge");
    await waitFor(() => expect(screen.getByRole("tab", { name: "edge:edge" })).toBeVisible());
    await addTab("mirage");

    const close = screen.getByRole("button", { name: "Close the edge:edge tab" });
    await userEvent.click(close);
    let confirmation = await screen.findByRole("dialog", { name: "Close the connection to edge?" });
    expect(confirmation).toHaveTextContent("Hold Shift while closing to skip this confirmation.");
    await userEvent.click(within(confirmation).getByRole("button", { name: "Keep it open" }));
    expect(screen.getAllByRole("tab")).toHaveLength(2);

    await userEvent.click(close);
    confirmation = await screen.findByRole("dialog", { name: "Close the connection to edge?" });
    await userEvent.click(within(confirmation).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.getAllByRole("tab")).toHaveLength(1));
    expect(screen.getByRole("tab")).toHaveAccessibleName("mirage:edge");
  });

  it("closes a connected tab at once when Shift is held", async () => {
    render(<SFTPWorkspace title="SFTP" aliases={["edge", "mirage"]} />);
    await chooseHost("edge");
    await waitFor(() => expect(screen.getByRole("tab", { name: "edge:edge" })).toBeVisible());
    await addTab("mirage");

    fireEvent.click(screen.getByRole("button", { name: "Close the edge:edge tab" }), { shiftKey: true });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getAllByRole("tab")).toHaveLength(1);
  });

  it("closes a restored tab that never connected without asking", async () => {
    seedStoredPanes([{ tabs: [{ alias: "edge", path: "/var/log" }, { alias: "", path: "" }] }]);
    render(<SFTPWorkspace title="SFTP" aliases={["edge"]} />);

    await userEvent.click(screen.getByRole("button", { name: "Close the edge:log tab" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getAllByRole("tab")).toHaveLength(1);
    expect(api.list).not.toHaveBeenCalled();
  });

  it("リモートセッションの切り替えで編集を破棄すると、ターミナルへ移る代わりに切り替えを続ける", async () => {
    serveNotes();
    const navigation = captureNavigationBlocker();
    const onNavigateLocation = vi.fn();
    render(<SFTPWorkspace title="SFTP" aliases={["edge"]} onNavigationBlockerChange={navigation.onNavigationBlockerChange} onNavigateLocation={onNavigateLocation} />);
    await chooseHost("edge");
    await editNotes();
    const switchRunTarget = vi.fn();

    expect(navigation.askToLeave(switchRunTarget)).toBe(false);
    const confirmation = await screen.findByRole("dialog", { name: "Leave without saving?" });
    expect(switchRunTarget).not.toHaveBeenCalled();
    await userEvent.click(within(confirmation).getByRole("button", { name: "Discard and leave" }));

    expect(switchRunTarget).toHaveBeenCalledOnce();
    expect(onNavigateLocation).not.toHaveBeenCalled();
  });

  it("asks before a tab with an unsaved remote edit is closed", async () => {
    serveNotes();
    render(<SFTPWorkspace title="SFTP" aliases={["edge", "mirage"]} />);

    await chooseHost("edge");
    await addTab("mirage");
    await userEvent.click(screen.getByRole("tab", { name: "edge:remote" }));
    await editNotes();

    const close = screen.getByRole("button", { name: "Close the edge:remote tab" });
    await userEvent.click(close);
    let confirmation = await screen.findByRole("dialog", { name: "Leave without saving?" });
    expect(confirmation).toHaveTextContent("edge:/remote/notes.txt has unsaved changes.");
    expect(screen.getAllByRole("tab")).toHaveLength(2);

    await userEvent.click(within(confirmation).getByRole("button", { name: "Keep editing" }));
    expect(screen.getAllByRole("tab")).toHaveLength(2);

    await userEvent.click(close);
    confirmation = await screen.findByRole("dialog", { name: "Leave without saving?" });
    await userEvent.click(within(confirmation).getByRole("button", { name: "Discard and leave" }));
    await waitFor(() => expect(screen.getAllByRole("tab")).toHaveLength(1));
    expect(screen.queryByRole("dialog", { name: "edge:/remote/notes.txt" })).not.toBeInTheDocument();
  });

  it("keeps the add action visible while overflowing tabs scroll", async () => {
    render(<SFTPWorkspace title="SFTP" aliases={["edge"]} />);

    const tablist = tabStrip("Left pane tabs");
    const add = screen.getByRole("button", { name: "New tab" });
    expect(tablist).toHaveClass("overflow-x-auto");
    expect(tablist).not.toContainElement(add);

    for (let index = 1; index < 8; index += 1) await addTab("edge");
    expect(within(tablist).getAllByRole("tab")).toHaveLength(8);
    expect(add).toBeDisabled();
  });

  it("offers no filter while a tab has nothing listed", async () => {
    seedStoredPanes([{ tabs: [{ alias: "edge", path: "/var/log" }] }]);
    render(<SFTPWorkspace title="SFTP" aliases={["edge"]} />);
    const tab = within(screen.getByRole("tabpanel"));
    expect(tab.getByRole("button", { name: "Connect" })).toBeVisible();
    expect(tab.queryByRole("searchbox", { name: "Filter entries" })).toBeNull();

    await userEvent.click(tab.getByRole("button", { name: "Connect" }));
    expect(await tab.findByRole("searchbox", { name: "Filter entries" })).toBeVisible();
  });

  it("offers to compare two tabs of one pane only once both hold a connection", async () => {
    seedStoredPanes([{ tabs: [{ alias: "edge", path: "/var/log" }, { alias: "", path: "" }] }]);
    render(<SFTPWorkspace title="SFTP" aliases={["edge", "mirage"]} />);
    const compareButton = () => screen.queryByRole("button", { name: "Compare directories" });
    expect(screen.getByRole("heading", { name: "SFTP" })).toBeVisible();
    expect(compareButton()).toBeNull();

    await userEvent.click(screen.getByRole("tab", { name: "New tab" }));
    await chooseHost("mirage");
    await waitFor(() => expect(api.list).toHaveBeenCalledWith("mirage", "", connecting));
    expect(compareButton()).toBeNull();

    await userEvent.click(screen.getByRole("tab", { name: "edge:log" }));
    expect(compareButton()).toBeNull();
    await userEvent.click(within(screen.getByRole("tabpanel")).getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(compareButton()).toBeInTheDocument());
    await userEvent.click(compareButton()!);
    expect(await screen.findByRole("dialog", { name: "Choose tabs to compare" })).toBeVisible();
  });

  it("opens this machine in a pane on the right with one press, and offers it only while there is one pane", async () => {
    seedStoredPanes([{ tabs: [{ alias: "edge", path: "/var/log" }] }]);
    render(<SFTPWorkspace title="SFTP" aliases={["edge"]} />);
    expect(document.querySelectorAll("[data-sftp-pane-tabs]")).toHaveLength(1);

    await userEvent.click(screen.getByRole("button", { name: "Side by side" }));

    const strips = document.querySelectorAll<HTMLElement>("[data-sftp-pane-tabs]");
    expect(strips).toHaveLength(2);
    expect(within(strips[1]!).getByRole("tab", { selected: true })).toHaveTextContent(/Local/u);
    expect(screen.queryByRole("button", { name: "Side by side" })).toBeNull();
  });

  it("restores tab locations without reconnecting until requested", async () => {
    seedStoredPanes([{ tabs: [
      { alias: "edge", path: "/var/log" },
      { alias: "mirage", path: "/srv" },
    ] }]);

    render(<SFTPWorkspace title="SFTP" aliases={["edge", "mirage"]} />);

    expect(api.list).not.toHaveBeenCalled();
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((tab) => tab.getAttribute("aria-label"))).toEqual(["edge:log", "mirage:srv"]);
    expect(screen.getByText("edge is disconnected")).toBeVisible();

    await userEvent.click(within(screen.getByRole("tabpanel")).getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(api.list).toHaveBeenCalledWith("edge", "/var/log", connecting));
    expect(api.list).not.toHaveBeenCalledWith("mirage", "/srv");
  });

  it("reopens a tab that was connected when the section was left, connected, and leaves the others waiting", async () => {
    const first = render(<SFTPWorkspace title="SFTP" aliases={["edge", "mirage"]} />);
    await chooseHost("edge");
    await waitFor(() => expect(screen.getByRole("tab", { name: "edge:edge" })).toBeVisible());
    first.unmount();
    seedStoredPanes([{ tabs: [{ alias: "edge", path: "/home/edge" }, { alias: "mirage", path: "/srv" }] }]);
    api.list.mockClear();

    render(<SFTPWorkspace title="SFTP" aliases={["edge", "mirage"]} />);

    await waitFor(() => expect(api.list).toHaveBeenCalledWith("edge", "/home/edge", connecting));
    expect(screen.queryByText("edge is disconnected")).not.toBeInTheDocument();
    expect(api.list).not.toHaveBeenCalledWith("mirage", "/srv", expect.anything());
  });

  it("restores a local tab and opens its remembered Windows directory without SSH hosts", async () => {
    seedStoredPanes([{ tabs: [{ alias: localHostAlias, path: "C:/Users" }] }]);
    api.listLocal.mockResolvedValue({ path: "C:/Users", home: "C:/Users", entries: [] });
    render(<SFTPWorkspace title="SFTP" aliases={[]} />);

    expect(screen.getByRole("tab", { name: "Local:Users" })).toBeVisible();
    await waitFor(() => expect(api.listLocal).toHaveBeenCalledWith("C:/Users"));
    expect(api.list).not.toHaveBeenCalled();
    expect(getHostButton(screen.getByRole("region", { name: "Local files" })))
      .toHaveAttribute("data-value", localHostAlias);
  });

  it("offers to compare a local tab and a remote tab once the remote one is connected", async () => {
    seedStoredPanes([
      { tabs: [{ alias: localHostAlias, path: "/home/alice" }] },
      { tabs: [{ alias: "edge", path: "/srv" }] },
    ]);
    api.listLocal.mockResolvedValue({ path: "/home/alice", home: "/home/alice", entries: [] });
    render(<SFTPWorkspace title="SFTP" aliases={["edge"]} />);

    await waitFor(() => expect(api.listLocal).toHaveBeenCalledWith("/home/alice"));
    expect(screen.queryByRole("button", { name: "Compare directories" })).toBeNull();
    expect(api.list).not.toHaveBeenCalled();

    await userEvent.click(within(screen.getByLabelText("Second remote pane")).getByRole("button", { name: "Connect" }));
    expect(await screen.findByRole("button", { name: "Compare directories" })).toBeEnabled();
  });

  it("uses the same back, forward, home, root and refresh controls for Local", async () => {
    api.listLocal.mockImplementation(async (requestedPath: string) => ({
      path: requestedPath || "/home/edge", home: "/home/edge", entries: [],
    }));
    render(<SFTPWorkspace title="SFTP" aliases={[]} />);
    await userEvent.click(getHostButton());
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Local.*sshc engine/ }));
    const local = screen.getByRole("region", { name: "Local files" });
    await waitFor(() => expect(api.listLocal).toHaveBeenCalledWith(""));
    await userEvent.click(within(local).getByRole("button", { name: "Edit local path" }));
    const input = within(local).getByRole("textbox", { name: "Engine filesystem path" });
    await userEvent.clear(input);
    await userEvent.type(input, "/srv/projects{Enter}");
    await waitFor(() => expect(api.listLocal).toHaveBeenCalledWith("/srv/projects"));
    await userEvent.click(within(local).getByRole("button", { name: "Back" }));
    await waitFor(() => expect(api.listLocal).toHaveBeenLastCalledWith("/home/edge"));
    await userEvent.click(within(local).getByRole("button", { name: "Forward" }));
    await waitFor(() => expect(api.listLocal).toHaveBeenLastCalledWith("/srv/projects"));
    await userEvent.click(within(local).getByRole("button", { name: "Folder actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Home directory" }));
    await waitFor(() => expect(api.listLocal).toHaveBeenLastCalledWith(""));
    await userEvent.click(within(local).getByRole("button", { name: "Folder actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Root directory" }));
    await waitFor(() => expect(api.listLocal).toHaveBeenLastCalledWith("/"));
    await userEvent.click(within(local).getByRole("button", { name: "Refresh directory" }));
    await waitFor(() => expect(api.listLocal).toHaveBeenLastCalledWith("/"));
  });

  it("keeps the Local pane mounted with its history while another tab is selected", async () => {
    api.listLocal.mockImplementation(async (requestedPath: string) => ({
      path: requestedPath || "/home/edge", home: "/home/edge", entries: [],
    }));
    render(<SFTPWorkspace title="SFTP" aliases={["edge"]} />);
    await userEvent.click(getHostButton());
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Local.*sshc engine/ }));
    const local = screen.getByRole("region", { name: "Local files" });
    await waitFor(() => expect(api.listLocal).toHaveBeenCalledWith(""));
    await userEvent.click(within(local).getByRole("button", { name: "Edit local path" }));
    const input = within(local).getByRole("textbox", { name: "Engine filesystem path" });
    await userEvent.clear(input);
    await userEvent.type(input, "/srv/projects{Enter}");
    await waitFor(() => expect(within(local).getByRole("button", { name: "Back" })).toBeEnabled());
    const requests = api.listLocal.mock.calls.length;

    await addTab("edge");
    expect(screen.queryByRole("region", { name: "Local files" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: "Local:projects" }));

    expect(screen.getByRole("region", { name: "Local files" })).toBe(local);
    expect(api.listLocal.mock.calls.length).toBe(requests);
    expect(within(local).getByRole("button", { name: "Back" })).toBeEnabled();
  });

  it("restores the sort order for each tab", async () => {
    api.list.mockResolvedValue({
      path: "/home/edge",
      entries: [{ name: "notes.txt", path: "/home/edge/notes.txt", type: "file", size: 12, mode: "0644", modifiedAt: "2026-09-15T00:00:00Z", revision: "r1" }],
    });
    const first = render(<SFTPWorkspace title="SFTP" aliases={["edge"]} />);
    await chooseHost("edge");
    const table = await screen.findByRole("table");
    await userEvent.click(within(table).getByRole("button", { name: /Size.*sort ascending/ }));
    await userEvent.click(within(table).getByRole("button", { name: /Size.*sort descending/ }));
    expect(within(table).getByRole("columnheader", { name: /Size/ })).toHaveAttribute("aria-sort", "descending");
    expect(storedPanes()[0]?.tabs[0]).toMatchObject({ sortKey: "size", sortDirection: "descending" });

    first.unmount();
    // The tab was connected when the section was left, so it reopens connected.
    render(<SFTPWorkspace title="SFTP" aliases={["edge"]} />);
    const restored = await screen.findByRole("table");
    expect(within(restored).getByRole("columnheader", { name: /Size/ })).toHaveAttribute("aria-sort", "descending");
  });

  it("keeps a tab's grid with the tab, across leaving and coming back", async () => {
    vi.mocked(api.list).mockResolvedValue({
      path: "/home/edge",
      entries: [{ name: "notes.txt", path: "/home/edge/notes.txt", type: "file", size: 12, mode: "0644", modifiedAt: "2026-09-15T00:00:00Z", revision: "r1" }],
    });
    const first = render(<SFTPWorkspace title="SFTP" aliases={["edge"]} />);
    await chooseHost("edge");
    await screen.findByRole("table");
    await userEvent.click(screen.getByRole("button", { name: "Grid" }));
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByRole("list", { name: "File list" })).toBeVisible();
    expect(storedPanes()[0]?.tabs[0]).toMatchObject({ view: "grid" });

    first.unmount();
    render(<SFTPWorkspace title="SFTP" aliases={["edge"]} />);
    expect(await screen.findByRole("list", { name: "File list" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Grid" })).toHaveAttribute("aria-pressed", "true");
  });

  it("ignores remembered tabs whose host is no longer declared", async () => {
    seedStoredPanes([{ tabs: [{ alias: "removed", path: "/gone" }] }]);

    render(<SFTPWorkspace title="SFTP" aliases={["edge"]} />);

    await waitFor(() => expect(screen.getByRole("tab", { name: "removed:gone" })).toBeVisible());
    expect(api.list).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("opens a second pane with a moved tab and closes it when its last tab leaves", async () => {
    render(<SFTPWorkspace title="SFTP" aliases={["edge", "mirage"]} />);

    await chooseHost("edge");
    await waitFor(() => expect(currentPath()).toHaveAttribute("data-path", "/home/edge"));
    const second = await openSecondPane("mirage");
    // The tab moved while it was still connecting, and it keeps connecting in its new pane.
    await waitFor(() => expect(api.list).toHaveBeenCalledWith("mirage", "", connecting));
    expect(storedPanes()).toHaveLength(2);
    const leftTabs = tabStrip("Left pane tabs");
    const rightTabs = tabStrip("Right pane tabs");
    expect(within(leftTabs).getAllByRole("tab").map((tab) => tab.getAttribute("aria-label"))).toEqual(["edge:edge"]);
    expect(await within(rightTabs).findByRole("tab", { name: "mirage:edge" })).toBeVisible();
    // The lone tab of a pane can be closed now that another pane exists.
    expect(within(second).getByRole("button", { name: "Close the mirage:edge tab" })).toBeVisible();
    expect(within(screen.getByLabelText("First remote pane")).getByRole("button", { name: "Close the edge:edge tab" })).toBeVisible();
    expect(storedPanes()[1]?.tabs.map((tab) => tab.alias)).toEqual(["mirage"]);

    (await within(rightTabs).findByRole("tab", { name: "mirage:edge" })).focus();
    await userEvent.keyboard("{Shift>}{ArrowLeft}{/Shift}");
    expect(screen.queryByRole("tablist", { name: "Right pane tabs" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Second remote pane")).not.toBeInTheDocument();
    expect(within(leftTabs).getAllByRole("tab").map((tab) => tab.getAttribute("aria-label"))).toEqual(["edge:edge", "mirage:edge"]);
    expect(within(leftTabs).getByRole("tab", { name: "mirage:edge" })).toHaveAttribute("aria-selected", "true");
    expect(storedPanes()).toEqual([expect.objectContaining({ activeIndex: 1 })]);
    expect(storedPanes()[0]?.tabs.map((tab) => tab.alias)).toEqual(["edge", "mirage"]);
    // The moved tab reopens where it was without another host round trip.
    expect(getHostButton()).toHaveAttribute("data-value", "mirage");
  });

  it("splits the pane by dragging a tab onto its right half and rejoins it by dropping on the other pane", async () => {
    render(<SFTPWorkspace title="SFTP" aliases={["edge", "mirage"]} />);
    await chooseHost("edge");
    await waitFor(() => expect(currentPath()).toHaveAttribute("data-path", "/home/edge"));
    const carried = new Map<string, string>();
    const dataTransfer = {
      effectAllowed: "", dropEffect: "", types: ["application/x-sshc-sftp-tab"], files: [],
      setData: (type: string, value: string) => { carried.set(type, value); },
      getData: (type: string) => carried.get(type) ?? "",
    };
    const dragOverAt = (target: HTMLElement, clientX: number) => {
      const event = createEvent.dragOver(target, { dataTransfer });
      Object.defineProperty(event, "clientX", { value: clientX });
      fireEvent(target, event);
    };
    const dropAt = (target: HTMLElement, clientX: number) => {
      const event = createEvent.drop(target, { dataTransfer });
      Object.defineProperty(event, "clientX", { value: clientX });
      fireEvent(target, event);
    };

    // Nothing to drop on until a tab is picked up; then the lone pane offers both halves.
    expect(document.querySelector("[data-sftp-tab-drop-target]")).toBeNull();
    fireEvent.dragStart(screen.getByRole("tab", { name: "edge:edge" }), { dataTransfer });
    expect(carried.get("application/x-sshc-sftp-tab")).not.toBe("");
    const halves = document.querySelector<HTMLElement>('[data-sftp-tab-drop-target="halves"]')!;
    vi.spyOn(halves, "getBoundingClientRect").mockReturnValue({ left: 0, width: 800, top: 0, height: 600, right: 800, bottom: 600, x: 0, y: 0, toJSON: () => ({}) });
    dragOverAt(halves, 100);
    expect(screen.getByText("Open in a new left pane")).toBeVisible();
    dragOverAt(halves, 700);
    expect(screen.getByText("Open in a new right pane")).toBeVisible();
    dropAt(halves, 700);

    const second = screen.getByLabelText("Second remote pane");
    expect(within(tabStrip("Right pane tabs")).getByRole("tab", { name: "edge:edge" })).toBeVisible();
    expect(within(tabStrip("Left pane tabs")).getByRole("tab", { name: "New tab" })).toBeVisible();
    expect(getHostButton(second)).toHaveAttribute("data-value", "edge");
    expect(document.querySelector("[data-sftp-tab-drop-target]")).toBeNull();
    // The tab was connected when it moved, so it reopens its directory at once.
    await waitFor(() => expect(within(second).getByTestId("sftp-current-path")).toHaveAttribute("data-path", "/home/edge"));
    expect(within(second).queryByText("edge is disconnected")).not.toBeInTheDocument();

    // With two panes the other pane is one target; the source pane offers none.
    fireEvent.dragStart(within(second).getByRole("tab", { name: "edge:edge" }), { dataTransfer });
    expect(within(second).queryByRole("tab", { name: "edge:edge" })).toBeInTheDocument();
    expect(document.querySelectorAll("[data-sftp-tab-drop-target]")).toHaveLength(1);
    const whole = screen.getByLabelText("First remote pane").querySelector<HTMLElement>('[data-sftp-tab-drop-target="whole"]')!;
    dragOverAt(whole, 100);
    expect(screen.getByText("Move to this pane")).toBeVisible();
    dropAt(whole, 100);

    expect(screen.queryByLabelText("Second remote pane")).not.toBeInTheDocument();
    expect(within(tabStrip("Left pane tabs")).getAllByRole("tab").map((tab) => tab.getAttribute("aria-label"))).toEqual(["New tab", "edge:edge"]);
  });

  it("starts in the engine home, navigates above it, and queues engine-side upload", async () => {
    api.listLocal.mockImplementation(async (requestedPath: string) => {
      const path = requestedPath || "/home/edge";
      const entries = path === "/home/edge" ? [
        { name: "notes.txt", path: "/home/edge/notes.txt", type: "file", size: 5, mode: "-rw-------", modifiedAt: "2026-09-17T08:00:00Z", revision: "notes" },
        { name: "reports", path: "/home/edge/reports", type: "directory", size: 0, mode: "drwx------", modifiedAt: "2026-09-17T08:00:00Z", revision: "reports" },
      ] : path === "/home/edge/reports" ? [
        { name: "report.txt", path: "/home/edge/reports/report.txt", type: "file", size: 6, mode: "-rw-------", modifiedAt: "2026-09-17T08:00:00Z", revision: "report" },
      ] : [{ name: "edge", path: "/home/edge", type: "directory", size: 0, mode: "drwx------", modifiedAt: "2026-09-17T08:00:00Z", revision: "edge" }];
      return { path, home: "/home/edge", entries };
    });
    const queue = vi.spyOn(sftpTransferManager, "addRemoteTransfers").mockResolvedValue(["local-job"]);
    try {
      render(<SFTPWorkspace title="SFTP" aliases={["edge"]} />);
      await chooseHost("edge");
      const second = await openSecondPane("Local");
      const local = screen.getByRole("region", { name: "Local files" });
      await waitFor(() => expect(within(local).getByRole("button", { name: /notes.txt/ })).toBeVisible());
      expect(within(local).getByRole("navigation", { name: "Local folder path" })).toHaveTextContent("~");
      await userEvent.click(within(local).getByRole("button", { name: "Folder actions" }));
      await userEvent.click(screen.getByRole("menuitem", { name: "Copy full path" }));
      expect(clipboard.writeText).toHaveBeenLastCalledWith("/home/edge");
      fireEvent.click(within(local).getByRole("navigation", { name: "Local folder path" }));
      const directPath = within(local).getByRole("textbox", { name: "Engine filesystem path" });
      expect(directPath).toHaveValue("/home/edge");
      fireEvent.keyDown(directPath, { key: "Escape" });
      await userEvent.click(within(local).getByRole("button", { name: /notes.txt/ }));
      await userEvent.click(within(local).getByRole("button", { name: "Upload selection" }));
      await waitFor(() => expect(queue).toHaveBeenCalledWith([
        expect.objectContaining({ sourcePath: "/home/edge/notes.txt", targetPath: "/home/edge/notes.txt" }),
      ], "put"));
      await userEvent.dblClick(within(local).getByRole("button", { name: "reports" }));
      await waitFor(() => expect(within(local).getByRole("button", { name: /report.txt/ })).toBeVisible());
      await userEvent.click(within(local).getByRole("button", { name: "Parent directory" }));
      await waitFor(() => expect(within(local).getByRole("button", { name: /notes.txt/ })).toBeVisible());
      await userEvent.click(within(local).getByRole("button", { name: "Parent directory" }));
      await waitFor(() => expect(api.listLocal).toHaveBeenCalledWith("/home"));
      await userEvent.click(within(local).getByRole("button", { name: "Edit local path" }));
      const pathInput = within(local).getByRole("textbox", { name: "Engine filesystem path" });
      await userEvent.clear(pathInput);
      await userEvent.type(pathInput, "/other{Enter}");
      await waitFor(() => expect(api.listLocal).toHaveBeenCalledWith("/other"));
      await userEvent.click(within(local).getByRole("button", { name: "Edit local path" }));
      const windowsPathInput = within(local).getByRole("textbox", { name: "Engine filesystem path" });
      await userEvent.clear(windowsPathInput);
      await userEvent.type(windowsPathInput, "C:/Users{Enter}");
      await waitFor(() => expect(api.listLocal).toHaveBeenCalledWith("C:/Users"));
      await userEvent.click(within(local).getByRole("button", { name: "Parent directory" }));
      await waitFor(() => expect(api.listLocal).toHaveBeenCalledWith("C:/"));
      await userEvent.click(getHostButton(local));
      await userEvent.click(within(screen.getByRole("dialog")).getByText("edge", { exact: true }));
      expect(getHostButton(second)).toHaveAttribute("data-value", "edge");
    } finally { queue.mockRestore(); }
  });

  it("shows the Local tab in the same sortable table as a remote host", async () => {
    api.listLocal.mockImplementation(async (requestedPath: string) => ({
      path: requestedPath || "/home/edge",
      home: "/home/edge",
      entries: [
        { name: "beta.txt", path: "/home/edge/beta.txt", type: "file", size: 20, mode: "-rw-r--r--", modifiedAt: "2026-09-16T08:00:00Z", revision: "beta" },
        { name: "alpha.txt", path: "/home/edge/alpha.txt", type: "file", size: 5, mode: "-rw-------", modifiedAt: "2026-09-17T08:00:00Z", revision: "alpha" },
        { name: "docs", path: "/home/edge/docs", type: "directory", size: 0, mode: "drwxr-xr-x", modifiedAt: "2026-09-15T08:00:00Z", revision: "docs" },
      ],
    }));
    const queue = vi.spyOn(sftpTransferManager, "addRemoteTransfers").mockResolvedValue(["local-job"]);
    try {
      const first = render(<SFTPWorkspace title="SFTP" aliases={["edge"]} />);
      await chooseHost("edge");
      await openSecondPane("Local");
      const local = screen.getByRole("region", { name: "Local files" });
      const table = await within(local).findByRole("table");
      // Same columns, same permissions and timestamps as the remote side.
      for (const column of [/Name/, /Modified/, /Size/, /Type/]) {
        expect(within(table).getByRole("columnheader", { name: column })).toBeVisible();
      }
      expect(within(table).getByRole("columnheader", { name: "Permissions" })).toBeVisible();
      expect(within(table).getByRole("row", { name: /alpha.txt/ })).toHaveTextContent("-rw-------");
      expect(within(table).getAllByRole("row")[1]).toHaveTextContent("..");
      expect(within(table).getAllByRole("row")[2]).toHaveTextContent("alpha.txt");
      await userEvent.click(within(table).getByRole("button", { name: /Size.*sort ascending/ }));
      expect(within(table).getAllByRole("row")[2]).toHaveTextContent("docs");
      expect(within(table).getAllByRole("row")[4]).toHaveTextContent("beta.txt");
      expect(storedPanes()[1]?.tabs[0]).toMatchObject({ alias: localHostAlias, sortKey: "size" });
      // Shift-click extends the selection and the toolbar sums it up like the remote one.
      await userEvent.click(within(table).getByRole("button", { name: "docs" }));
      fireEvent.click(within(table).getByRole("button", { name: "beta.txt" }), { shiftKey: true });
      expect(within(local).getByText("3 selected · 25 B")).toBeVisible();
      await userEvent.click(within(table).getByRole("checkbox", { name: "Select docs" }));
      expect(within(local).getByText("2 selected · 25 B")).toBeVisible();
      await userEvent.click(within(local).getByRole("button", { name: "Upload selection" }));
      await waitFor(() => expect(queue).toHaveBeenCalledWith([
        expect.objectContaining({ sourcePath: "/home/edge/beta.txt", targetPath: "/home/edge/beta.txt" }),
        expect.objectContaining({ sourcePath: "/home/edge/alpha.txt", targetPath: "/home/edge/alpha.txt" }),
      ], "put"));
      await userEvent.click(within(table).getByRole("checkbox", { name: "Select all entries" }));
      expect(within(local).getByText("3 selected · 25 B")).toBeVisible();
      await userEvent.click(within(local).getByRole("button", { name: "Clear selection" }));
      // The keyboard model is the shared one: arrows move, Enter opens a folder.
      within(table).getByRole("button", { name: "docs" }).focus();
      await userEvent.keyboard("{Enter}");
      await waitFor(() => expect(api.listLocal).toHaveBeenLastCalledWith("/home/edge/docs"));

      first.unmount();
      render(<SFTPWorkspace title="SFTP" aliases={["edge"]} />);
      const restoredLocal = await screen.findByRole("region", { name: "Local files" });
      const restoredTable = await within(restoredLocal).findByRole("table");
      expect(within(restoredTable).getByRole("columnheader", { name: /Size/ })).toHaveAttribute("aria-sort", "ascending");
    } finally { queue.mockRestore(); }
  });

  it("offers the Local pane only what the engine's disk can do", async () => {
    api.listLocal.mockResolvedValue({
      path: "/home/edge", home: "/home/edge",
      entries: [{ name: "notes.txt", path: "/home/edge/notes.txt", type: "file", size: 5, mode: "-rw-------", modifiedAt: "2026-09-17T08:00:00Z", revision: "notes" }],
    });
    const onOpenTerminal = vi.fn();
    render(<SFTPWorkspace title="SFTP" aliases={["edge"]} onOpenTerminal={onOpenTerminal} />);
    await chooseHost("edge");
    const remote = screen.getByRole("region", { name: "Remote files" });
    expect(within(remote).getByRole("button", { name: "Create or upload" })).toBeInTheDocument();
    expect(within(remote).getByRole("button", { name: "Search everything under this directory" })).toBeInTheDocument();
    expect(within(remote).getByRole("button", { name: "Open Terminal here" })).toBeInTheDocument();
    await openSecondPane("Local");
    const local = screen.getByRole("region", { name: "Local files" });
    await waitFor(() => expect(within(local).getByRole("button", { name: "notes.txt" })).toBeVisible());
    // The same toolbar and filter, without the operations the engine has no API for.
    expect(within(local).getByRole("button", { name: "Refresh directory" })).toBeInTheDocument();
    expect(within(local).getByRole("searchbox", { name: "Filter entries" })).toBeInTheDocument();
    expect(within(local).getByRole("button", { name: "Create or upload" })).toBeInTheDocument();
    expect(within(local).queryByRole("button", { name: "Search everything under this directory" })).not.toBeInTheDocument();
    await userEvent.click(within(local).getByRole("button", { name: "Open Terminal here" }));
    expect(onOpenTerminal).toHaveBeenCalledWith(localHostAlias, "/home/edge");
    fireEvent.contextMenu(within(local).getByRole("button", { name: "notes.txt" }));
    const contextMenu = await screen.findByRole("menu", { name: "Actions for notes.txt" });
    const items = within(contextMenu).getAllByRole("menuitem").map((item) => item.textContent);
    expect(items).toContain("Upload selection");
    expect(items).toContain("Copy full path");
    expect(items).toContain("Delete");
    expect(items).toContain("Rename");
    expect(items).toContain("Details");
    expect(items).toContain("Edit file");
    for (const missing of ["New empty file", "Move to folder", "Duplicate", "Download"]) expect(items).not.toContain(missing);
  });

  it("moves rows dropped on another directory of the same host and ignores rows dropped where they came from", async () => {
    api.list.mockImplementation(async (_alias: string, requestedPath: string) => {
      const path = requestedPath === "" ? "/srv" : requestedPath;
      return {
        path,
        entries: path === "/srv"
          ? [{ name: "remote.log", path: "/srv/remote.log", type: "file", size: 8, mode: "0644", modifiedAt: "2026-09-17T08:00:00Z", revision: "remote" }]
          : [],
      };
    });
    const queue = vi.spyOn(sftpTransferManager, "addRemoteTransfers").mockResolvedValue(["job"]);
    try {
      render(<SFTPWorkspace title="SFTP" aliases={["edge"]} />);
      await chooseHost("edge");
      const second = await openSecondPane("edge");
      await userEvent.click(within(second).getByRole("button", { name: "Edit path" }));
      const remotePath = within(second).getByRole("textbox", { name: "Remote path" });
      await userEvent.clear(remotePath);
      await userEvent.type(remotePath, "/var/log{Enter}");
      await waitFor(() => expect(api.list).toHaveBeenCalledWith("edge", "/var/log"));
      const first = screen.getByLabelText("First remote pane");
      const carried = new Map<string, string>();
      const dataTransfer = {
        effectAllowed: "", dropEffect: "", types: ["application/x-sshc-sftp-entries"], files: [],
        setData: (type: string, value: string) => { carried.set(type, value); },
        getData: (type: string) => carried.get(type) ?? "",
      };
      const row = within(first).getByRole("row", { name: /remote.log/ });

      // Back into /srv: nothing happens, no dialog asks anything.
      fireEvent.dragStart(row, { dataTransfer });
      fireEvent.drop(within(first).getByLabelText("Upload files or folders to the current remote directory"), { dataTransfer });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(queue).not.toHaveBeenCalled();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

      // Into /var/log on the same host: a move, without asking copy or move.
      fireEvent.dragStart(row, { dataTransfer });
      fireEvent.drop(within(second).getByLabelText("Upload files or folders to the current remote directory"), { dataTransfer });
      await waitFor(() => expect(queue).toHaveBeenLastCalledWith([
        expect.objectContaining({ sourceAlias: "edge", sourcePath: "/srv/remote.log", targetAlias: "edge", targetPath: "/var/log/remote.log" }),
      ], "move"));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    } finally { queue.mockRestore(); }
  });

  it("shows the paths of the files and the destination folder before transferring rows dropped on another host", async () => {
    api.list.mockImplementation(async (alias: string) => ({
      path: alias === "pelican" ? "/srv/releases" : "/srv/backups",
      entries: alias === "pelican" ? ["nginx.conf", "notes.txt"].map((name) => (
        { name, path: `/srv/releases/${name}`, type: "file", size: 8, mode: "-rw-r--r--", modifiedAt: "2026-12-20T08:00:00Z", revision: name }
      )) : [],
    }));
    const queue = vi.spyOn(sftpTransferManager, "addRemoteTransfers").mockResolvedValue(["job"]);
    try {
      render(<SFTPWorkspace title="SFTP" aliases={["pelican", "mirage"]} />);
      await chooseHost("pelican");
      const second = await openSecondPane("mirage");
      const first = screen.getByLabelText("First remote pane");
      const carried = new Map<string, string>();
      const dataTransfer = {
        effectAllowed: "", dropEffect: "", types: ["application/x-sshc-sftp-entries"], files: [],
        setData: (type: string, value: string) => { carried.set(type, value); },
        getData: (type: string) => carried.get(type) ?? "",
      };
      await userEvent.click(await within(first).findByRole("checkbox", { name: "Select all entries" }));
      fireEvent.dragStart(within(first).getByRole("row", { name: /nginx.conf/ }), { dataTransfer });
      fireEvent.drop(within(second).getByLabelText("Upload files or folders to the current remote directory"), { dataTransfer });

      const dialog = await screen.findByRole("dialog", { name: "Transfer 2 items to mirage?" });
      expect(dialog).toHaveTextContent("mirage:/srv/backups");
      expect(within(dialog).getAllByRole("listitem").map((item) => item.textContent)).toEqual(["/srv/releases/nginx.conf", "/srv/releases/notes.txt"]);
      expect(queue).not.toHaveBeenCalled();

      await userEvent.click(within(dialog).getByRole("button", { name: "Copy here" }));
      await waitFor(() => expect(queue).toHaveBeenLastCalledWith([
        expect.objectContaining({ sourceAlias: "pelican", sourcePath: "/srv/releases/nginx.conf", targetAlias: "mirage", targetPath: "/srv/backups/nginx.conf" }),
        expect.objectContaining({ sourceAlias: "pelican", sourcePath: "/srv/releases/notes.txt", targetAlias: "mirage", targetPath: "/srv/backups/notes.txt" }),
      ], "copy"));
    } finally { queue.mockRestore(); }
  });

  it("puts rows dragged from Local onto a host and gets rows dragged from a host onto Local", async () => {
    api.list.mockResolvedValue({
      path: "/srv",
      entries: [{ name: "remote.log", path: "/srv/remote.log", type: "file", size: 8, mode: "0644", modifiedAt: "2026-09-17T08:00:00Z", revision: "remote" }],
    });
    api.listLocal.mockResolvedValue({
      path: "/home/edge", home: "/home/edge",
      entries: [{ name: "notes.txt", path: "/home/edge/notes.txt", type: "file", size: 5, mode: "-rw-------", modifiedAt: "2026-09-17T08:00:00Z", revision: "notes" }],
    });
    const queue = vi.spyOn(sftpTransferManager, "addRemoteTransfers").mockResolvedValue(["job"]);
    try {
      render(<SFTPWorkspace title="SFTP" aliases={["edge"]} />);
      await chooseHost("edge");
      await openSecondPane("Local");
      const local = screen.getByRole("region", { name: "Local files" });
      const remote = screen.getByRole("region", { name: "Remote files" });
      await waitFor(() => expect(within(local).getByRole("button", { name: "notes.txt" })).toBeVisible());
      const carried = new Map<string, string>();
      const dataTransfer = {
        effectAllowed: "", dropEffect: "", types: ["application/x-sshc-sftp-entries"], files: [],
        setData: (type: string, value: string) => { carried.set(type, value); },
        getData: (type: string) => carried.get(type) ?? "",
      };
      fireEvent.dragStart(within(local).getByRole("row", { name: /notes.txt/ }), { dataTransfer });
      fireEvent.drop(within(remote).getByLabelText("Upload files or folders to the current remote directory"), { dataTransfer });
      await waitFor(() => expect(queue).toHaveBeenLastCalledWith([
        expect.objectContaining({ sourceAlias: "edge", sourcePath: "/home/edge/notes.txt", targetAlias: "edge", targetPath: "/srv/notes.txt" }),
      ], "put"));
      carried.clear();
      fireEvent.dragStart(within(remote).getByRole("row", { name: /remote.log/ }), { dataTransfer });
      fireEvent.drop(within(local).getByLabelText("Local file list and drop zone"), { dataTransfer });
      await waitFor(() => expect(queue).toHaveBeenLastCalledWith([
        expect.objectContaining({ sourceAlias: "edge", sourcePath: "/srv/remote.log", targetAlias: "edge", targetPath: "/home/edge/remote.log" }),
      ], "get"));
    } finally { queue.mockRestore(); }
  });

  describe("selected rows of a kind that cannot be transferred", () => {
    const entry = (name: string, type: string, extra: object = {}) => (
      { name, path: `/srv/${name}`, type, size: 8, mode: "-rw-r--r--", modifiedAt: "2026-12-20T08:00:00Z", revision: name, ...extra }
    );
    // current はリンク先のあるリンク、old は無いリンク。
    const entries = [entry("app.conf", "file"), entry("current", "symlink", { linkTarget: "release.conf", targetType: "file" }), entry("old", "symlink", { linkTarget: "gone" })];
    const dropZone = "Upload files or folders to the current remote directory";
    let queue: MockInstance<typeof sftpTransferManager.addRemoteTransfers>;

    beforeEach(() => {
      api.list.mockImplementation(async (alias: string, requested: string) => ({
        path: alias === "mirage" ? "/backups" : requested || "/srv", entries: alias === "pelican" && (requested || "/srv") === "/srv" ? entries : [],
      }));
      api.listLocal.mockResolvedValue({ path: "/home/pelican", home: "/home/pelican", entries: [] });
      queue = vi.spyOn(sftpTransferManager, "addRemoteTransfers").mockResolvedValue(["job"]);
    });
    afterEach(() => { queue.mockRestore(); });

    async function openPanes(second: string) {
      render(<SFTPWorkspace title="SFTP" aliases={["pelican", "mirage"]} />);
      await chooseHost("pelican");
      const target = await openSecondPane(second);
      const source = screen.getByLabelText("First remote pane");
      await userEvent.click(await within(source).findByRole("checkbox", { name: "Select all entries" }));
      return { source, target };
    }

    function dragSelection(from: HTMLElement, onto: HTMLElement) {
      const carried = new Map<string, string>();
      const dataTransfer = {
        effectAllowed: "", dropEffect: "", types: ["application/x-sshc-sftp-entries"], files: [],
        setData: (type: string, value: string) => { carried.set(type, value); },
        getData: (type: string) => carried.get(type) ?? "",
      };
      fireEvent.dragStart(within(from).getByRole("row", { name: /app.conf/ }), { dataTransfer });
      fireEvent.drop(onto, { dataTransfer });
    }

    it("are named after a copy to another host, and the notice can be closed", async () => {
      const { source, target } = await openPanes("mirage");
      dragSelection(source, within(target).getByLabelText(dropZone));
      await userEvent.click(within(await screen.findByRole("dialog", { name: "Transfer 1 item to mirage?" })).getByRole("button", { name: "Copy here" }));
      const notice = await within(target).findByText(/^Not transferred \(2\)/);
      expect(notice).toHaveTextContent("current, old");
      expect(queue).toHaveBeenLastCalledWith([expect.objectContaining({ sourcePath: "/srv/app.conf" })], "copy");
      await userEvent.click(within(target).getByRole("button", { name: "Hide this notice" }));
      expect(notice).not.toBeInTheDocument();
    });

    it("are not said to be left out when the transfer to another host is not confirmed", async () => {
      const { source, target } = await openPanes("mirage");
      dragSelection(source, within(target).getByLabelText(dropZone));
      await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));
      expect(screen.queryByText(/^Not transferred/)).not.toBeInTheDocument();
    });

    it("are named after a move within the host", async () => {
      const { source, target } = await openPanes("pelican");
      await userEvent.click(within(target).getByRole("button", { name: "Edit path" }));
      const remotePath = within(target).getByRole("textbox", { name: "Remote path" });
      await userEvent.clear(remotePath);
      await userEvent.type(remotePath, "/var/log{Enter}");
      await waitFor(() => expect(api.list).toHaveBeenCalledWith("pelican", "/var/log"));
      dragSelection(source, within(target).getByLabelText(dropZone));
      expect(await within(target).findByText(/^Not transferred \(2\)/)).toHaveTextContent("current, old");
      expect(queue).toHaveBeenLastCalledWith([expect.objectContaining({ sourcePath: "/srv/app.conf" })], "move");
    });

    it("are not named when the rows are dropped back where they came from", async () => {
      const { source } = await openPanes("mirage");
      dragSelection(source, within(source).getByLabelText(dropZone));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(queue).not.toHaveBeenCalled();
      expect(screen.queryByText(/^Not transferred/)).not.toBeInTheDocument();
    });

    it("are named after a drop onto Local", async () => {
      const { source, target } = await openPanes("Local");
      dragSelection(source, within(target).getByLabelText("Local file list and drop zone"));
      expect(await within(target).findByText(/^Not transferred \(2\)/)).toHaveTextContent("current, old");
      expect(queue).toHaveBeenLastCalledWith([expect.objectContaining({ sourcePath: "/srv/app.conf" })], "get");
    });

    it("are named after a download to the Local pane", async () => {
      const { source } = await openPanes("Local");
      await userEvent.click(within(source).getByRole("button", { name: "Download" }));
      expect(await within(source).findByText(/^Not transferred \(2\)/)).toHaveTextContent("current, old");
      expect(queue).toHaveBeenLastCalledWith([expect.objectContaining({ sourcePath: "/srv/app.conf" })], "get");
    });

    it("are named after a download to the browser, which leaves out only what it cannot read", async () => {
      const download = vi.spyOn(sftpTransferManager, "addDownload").mockResolvedValue("job");
      try {
        render(<SFTPWorkspace title="SFTP" aliases={["pelican"]} />);
        await chooseHost("pelican");
        await userEvent.click(await screen.findByRole("checkbox", { name: "Select all entries" }));
        await userEvent.click(screen.getByRole("button", { name: "Download" }));
        expect(await screen.findByText(/^Not downloaded \(1\)/)).toHaveTextContent("old");
        expect(download.mock.calls.map(([{ remotePath }]) => remotePath)).toEqual(["/srv/app.conf", "/srv/current"]);
      } finally { download.mockRestore(); }
    });
  });

  it("ignores dropped rows that this page did not start dragging", async () => {
    api.list.mockResolvedValue({ path: "/srv", entries: [] });
    const queue = vi.spyOn(sftpTransferManager, "addRemoteTransfers").mockResolvedValue(["job"]);
    try {
      render(<SFTPWorkspace title="SFTP" aliases={["edge"]} />);
      await chooseHost("edge");
      // Another origin can put anything it likes into the drag data store. The
      // rows themselves never travel there, so a forged token resolves to nothing
      // and no engine transfer is queued.
      const forged = JSON.stringify({ alias: "sshc://local", entries: [{ name: "id_ed25519", path: "~/.ssh/id_ed25519", type: "file", size: 1 }] });
      const dataTransfer = {
        effectAllowed: "", dropEffect: "", types: ["application/x-sshc-sftp-entries"], files: [],
        setData: () => {}, getData: (type: string) => (type === "application/x-sshc-sftp-entries" ? forged : ""),
      };
      fireEvent.drop(screen.getByLabelText("Upload files or folders to the current remote directory"), { dataTransfer });
      await waitFor(() => expect(screen.getByText("This remote drag could not be read.")).toBeVisible());
      expect(queue).not.toHaveBeenCalled();
    } finally { queue.mockRestore(); }
  });

  it("keeps a Windows network share as one local root", async () => {
    api.listLocal.mockImplementation(async (requestedPath: string) => ({
      path: requestedPath || "//server/share/Users/Me",
      home: "//server/share/Users/Me",
      entries: [],
    }));
    render(<SFTPWorkspace title="SFTP" aliases={["edge"]} />);
    await userEvent.click(getHostButton());
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Local.*sshc engine/ }));
    const local = screen.getByRole("region", { name: "Local files" });
    // Inside the home folder the trail starts at "~"; above it, the share is one crumb.
    await waitFor(() => expect(within(local).getByRole("navigation", { name: "Local folder path" })).toHaveTextContent("~"));
    await userEvent.click(within(local).getByRole("button", { name: "Parent directory" }));
    await waitFor(() => expect(api.listLocal).toHaveBeenCalledWith("//server/share/Users"));
    await waitFor(() => expect(within(local).getByRole("navigation", { name: "Local folder path" })).toHaveTextContent("//server/share/Users"));
    await userEvent.click(within(local).getByRole("button", { name: "Parent directory" }));
    await waitFor(() => expect(api.listLocal).toHaveBeenCalledWith("//server/share/"));
    expect(within(local).queryByRole("button", { name: "Parent directory" })).not.toBeInTheDocument();
    expect(within(local).getByRole("navigation", { name: "Local folder path" })).toHaveTextContent("//server/share/");
  });

  it("keeps a tab with an unsaved edit in its pane", async () => {
    api.list.mockResolvedValue({
      path: "/remote",
      entries: [{ name: "notes.txt", path: "/remote/notes.txt", type: "file", size: 6, mode: "0644", modifiedAt: "", revision: "rev" }],
    });
    api.readText.mockResolvedValue({
      entry: { name: "notes.txt", path: "/remote/notes.txt", type: "file", size: 6, mode: "0644", modifiedAt: "", revision: "rev" },
      contents: "hello\n",
      revision: "rev",
    });
    seedStoredPanes([
      { tabs: [{ alias: "", path: "" }] },
      { tabs: [{ alias: "edge", path: "/remote" }] },
    ]);
    render(<SFTPWorkspace title="SFTP" aliases={["edge"]} />);

    const second = screen.getByLabelText("Second remote pane");
    await userEvent.click(within(second).getByRole("button", { name: "Connect" }));
    await userEvent.dblClick(await within(second).findByRole("button", { name: "notes.txt" }));
    const details = await screen.findByRole("dialog", { name: "Details for notes.txt" });
    await userEvent.click(within(details).getByRole("button", { name: "Edit file" }));
    const editor = await screen.findByRole("textbox", { name: "Remote file contents" });
    await userEvent.type(editor, "changed");
    await screen.findByText("Unsaved");

    // Moving would remount the panel and lose the edit, so the tab stays put.
    const tab = within(second).getByRole("tab", { name: "edge:remote" });
    expect(tab.closest("[draggable]")).toHaveAttribute("draggable", "false");
    tab.focus();
    await userEvent.keyboard("{Shift>}{ArrowLeft}{/Shift}");
    expect(screen.getByLabelText("Second remote pane")).toBe(second);
    expect(within(second).getByRole("tab", { name: "edge:remote" })).toBe(tab);
    expect(screen.getByRole("textbox", { name: "Remote file contents" })).toHaveValue("hello\nchanged");
  });

  it("restores independent tabs in both panes", async () => {
    seedStoredPanes([
      { tabs: [{ alias: "edge", path: "/var/log" }] },
      { tabs: [{ alias: "mirage", path: "/srv" }, { alias: "edge", path: "/tmp" }], activeIndex: 1 },
    ]);

    render(<SFTPWorkspace title="SFTP" aliases={["edge", "mirage"]} />);

    const leftTabs = tabStrip("Left pane tabs");
    const rightTabs = tabStrip("Right pane tabs");
    expect(api.list).not.toHaveBeenCalled();
    await waitFor(() => expect(within(leftTabs).getAllByRole("tab").map((tab) => tab.getAttribute("aria-label"))).toEqual(["edge:log"]));
    expect(within(rightTabs).getAllByRole("tab").map((tab) => tab.getAttribute("aria-label"))).toEqual(["mirage:srv", "edge:tmp"]);
    expect(within(rightTabs).getByRole("tab", { name: "edge:tmp" })).toHaveAttribute("aria-selected", "true");
    expect(getHostButton(screen.getByLabelText("Second remote pane"))).toHaveAttribute("data-value", "edge");
    expect(within(screen.getByLabelText("First remote pane")).getByText("edge is disconnected")).toBeVisible();
    expect(within(screen.getByLabelText("Second remote pane")).getByText("edge is disconnected")).toBeVisible();
  });

  it("leaves out a remembered pane without usable tabs and selects the first tab when the stored position is out of range", () => {
    seedStoredPanes([
      { tabs: "broken" },
      { tabs: [{ alias: "edge", path: "/srv" }, { alias: "mirage", path: "/tmp" }], activeIndex: 5 },
    ]);

    render(<SFTPWorkspace title="SFTP" aliases={["edge", "mirage"]} />);

    expect(screen.queryByRole("tablist", { name: "Right pane tabs" })).not.toBeInTheDocument();
    const tabs = within(tabStrip("Left pane tabs")).getAllByRole("tab");
    expect(tabs.map((tab) => tab.getAttribute("aria-label"))).toEqual(["edge:srv", "mirage:tmp"]);
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
  });

  it("combines restored panes into one compact tab strip and keeps each directory", async () => {
    const originalMatchMedia = window.matchMedia;
    seedStoredPanes([
      { tabs: [{ alias: "", path: "" }] },
      { tabs: [{ alias: "mirage", path: "/srv" }] },
    ]);
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes("(max-width: 767px)"),
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    try {
      const workspace = render(<SFTPWorkspace title="SFTP" aliases={["edge", "mirage"]} />);

      expect(tabStrip("File tabs")).toBeVisible();
      expect(screen.getAllByRole("tablist")).toHaveLength(1);
      expect(screen.queryByRole("tablist", { name: "Right pane tabs" })).not.toBeInTheDocument();
      expect(screen.getByLabelText("First remote pane")).toBeVisible();
      expect(screen.getByLabelText("Second remote pane")).not.toBeVisible();
      expect(screen.queryByRole("separator", { name: "Resize the panes" })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Compare directories" })).toBeNull();
      expect(storedPanes()).toHaveLength(2);
      const tabs = tabStrip("File tabs");
      await userEvent.click(within(tabs).getByRole("tab", { name: "mirage:srv" }));
      const second = screen.getByLabelText("Second remote pane");
      expect(second).toBeVisible();
      expect(screen.getByLabelText("First remote pane")).not.toBeVisible();
      expect(tabStrip("File tabs")).toBeVisible();
      await userEvent.click(within(second).getByRole("button", { name: "Connect" }));
      await waitFor(() => expect(within(second).getByTestId("sftp-current-path")).toHaveAttribute("data-path", "/srv"));
      expect(api.list).toHaveBeenCalledOnce();
      await userEvent.click(within(tabs).getByRole("tab", { name: "New tab" }));
      expect(tabStrip("File tabs")).toBeVisible();
      await userEvent.click(within(tabs).getByRole("tab", { name: "mirage:srv" }));
      expect(within(second).getByTestId("sftp-current-path")).toHaveAttribute("data-path", "/srv");
      expect(api.list).toHaveBeenCalledOnce();
      expect(storedPanes()).toEqual([
        { tabs: [{ alias: "", path: "", sortKey: "name", sortDirection: "ascending", view: "list" }], activeIndex: 0 },
        { tabs: [{ alias: "mirage", path: "/srv", sortKey: "name", sortDirection: "ascending", view: "list" }], activeIndex: 0 },
      ]);
      workspace.rerender(<SFTPWorkspace title="SFTP" aliases={["edge", "mirage"]} target={{ alias: "edge", path: "/var/log/report.txt", action: "browse", request: 1 }} />);
      await waitFor(() => expect(api.list).toHaveBeenLastCalledWith("edge", "/var/log", connecting));
      expect(getHostButton(second)).toHaveAttribute("data-value", "edge");
      expect(storedPanes()[0]?.tabs[0]?.alias).toBe("");
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it("sends an external target to the remaining pane after the panes are rejoined", async () => {
    const handled = vi.fn();
    const { rerender } = render(
      <SFTPWorkspace title="SFTP" aliases={["edge"]} onTargetHandled={handled} />,
    );

    const second = await openSecondPane("edge");
    fireEvent.pointerDown(second);
    within(second).getByRole("tab", { selected: true }).focus();
    await userEvent.keyboard("{Shift>}{ArrowLeft}{/Shift}");
    expect(screen.queryByLabelText("Second remote pane")).not.toBeInTheDocument();
    rerender(
      <SFTPWorkspace title="SFTP"
        aliases={["edge"]}
        target={{ alias: "edge", path: "/var/log", action: "browse", request: 1 }}
        onTargetHandled={handled}
      />,
    );

    await waitFor(() => expect(handled).toHaveBeenCalledWith(1));
    expect(getHostButton()).toHaveAttribute("data-value", "edge");
  });

  it("opens an external remote target after the visible tab was switched to Local", async () => {
    api.listLocal.mockResolvedValue({ path: "/home/edge", home: "/home/edge", entries: [] });
    const handled = vi.fn();
    const { rerender } = render(<SFTPWorkspace title="SFTP" aliases={["edge"]} onTargetHandled={handled} />);
    await userEvent.click(getHostButton());
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Local.*sshc engine/ }));
    await waitFor(() => expect(api.listLocal).toHaveBeenCalledWith(""));

    rerender(<SFTPWorkspace title="SFTP" aliases={["edge"]}
      target={{ alias: "edge", path: "/var/log", action: "browse", request: 7 }} onTargetHandled={handled} />);
    await waitFor(() => expect(handled).toHaveBeenCalledWith(7));
    expect(getHostButton()).toHaveAttribute("data-value", "edge");
    expect(api.list).toHaveBeenCalledWith("edge", "/var", connecting);
  });

  it("downloads a terminal-linked remote file while the visible tab still shows Local", async () => {
    seedStoredPanes([{ tabs: [{ alias: localHostAlias, path: "/home/edge" }] }]);
    api.listLocal.mockResolvedValue({ path: "/home/edge", home: "/home/edge", entries: [] });
    api.list.mockResolvedValue({
      path: "/var/log",
      entries: [{ name: "app.log", path: "/var/log/app.log", type: "file", size: 12, mode: "0644", modifiedAt: "", revision: "rev" }],
    });
    const addDownload = vi.spyOn(sftpTransferManager, "addDownload").mockResolvedValue("download-one");
    try {
      render(<SFTPWorkspace title="SFTP" aliases={["edge"]}
        target={{ alias: "edge", path: "/var/log/app.log", action: "download", request: 9 }} />);
      // The pane was showing the engine's disk when the link arrived. The
      // transfer must be decided from the linked host, not from that pane.
      await waitFor(() => expect(addDownload).toHaveBeenCalledWith({ alias: "edge", remotePath: "/var/log/app.log", kind: "file", totalBytes: 12 }));
    } finally { addDownload.mockRestore(); }
  });
});
