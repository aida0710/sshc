import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import { localHostAlias } from "./localHost";
import { remoteMetadataApi } from "./remoteMetadataApi";
import { SFTPPanel } from "./SFTPPanel";
import { mobileViewportQuery } from "../ui/useMediaQuery";
import { ApiError } from "../api/client";
import { knownHostsApi } from "../api/knownHosts";
import { sftpTransferManager } from "./transferManager";
import { ToastProvider } from "../ui/ToastProvider";
import { resetSettingsForTests } from "../settings/settingsStore";
import { settingsDocument } from "../testing/settingsServer";
import type { UploadChunk, UploadCompletion, UploadStart } from "./api";

const api = vi.hoisted(() => ({
  list: vi.fn(),
  listLocal: vi.fn(),
  readText: vi.fn(),
  saveText: vi.fn(),
  upload: vi.fn(),
  mkdir: vi.fn(),
  createEmptyFile: vi.fn(),
  rename: vi.fn(),
  search: vi.fn(),
  directoryStats: vi.fn(),
  chmod: vi.fn(),
  download: vi.fn(),
  startUpload: vi.fn(),
	appendUpload: vi.fn(),
  completeUpload: vi.fn(),
  cancelUpload: vi.fn(),
  createTransfer: vi.fn(),
  updateTransfer: vi.fn(),
  streamDownload: vi.fn(),
  saveDownload: vi.fn(),
  downloadLocalFile: vi.fn(),
  listTransfers: vi.fn(),
  downloadConnections: { reserve: () => ({ ready: async () => {}, release: () => {} }), whenFreed: () => {} },
  previewFile: vi.fn(),
  clearFinishedTransfers: vi.fn(),
  connectionAttempt: vi.fn(),
  answerHostKey: vi.fn(),
}));
const permissions = vi.hoisted(() => ({ plan: vi.fn(), apply: vi.fn() }));
const clipboard = vi.hoisted(() => ({ writeText: vi.fn(async () => undefined) }));

vi.mock("./api", () => ({ sftpApi: api }));
// The details dialog previews text in the editor; jsdom cannot run Monaco.
vi.mock("../editor/MonacoEditor", () => ({
  MonacoEditor: ({ value, onChange, readOnly }: { value: string; onChange: (value: string) => void; readOnly: boolean }) => readOnly
    ? <pre>{value}</pre>
    : <textarea aria-label="Remote file contents" value={value} onChange={(event) => onChange(event.currentTarget.value)} />,
}));
vi.mock("./chmodApi", async (importOriginal) => ({
  ...await importOriginal<typeof import("./chmodApi")>(), chmodApi: permissions,
}));
vi.mock("../ui/clipboard", () => ({ clipboard: { readText: vi.fn(), writeText: clipboard.writeText } }));
vi.mock("../api/recentConnections", () => ({ recentConnectionsApi: { recentConnections: vi.fn(async () => ({ connections: [] })) } }));

// The listing that opens a host's SSH connection names the attempt the pane reads its stage from, and can be ended
// when the pane moves on.
const connecting = { attempt: expect.any(String), signal: expect.any(AbortSignal) };

async function chooseHost(alias: string) {
  await userEvent.click(screen.getByRole("button", { name: "Host" }));
  const label = await screen.findByText(alias, { selector: "span.font-medium" });
  await userEvent.click(label.closest("button")!);
}

// holdRow keeps a finger on a row until the long press has been taken, then lifts it.
async function holdRow(row: HTMLElement, chosen: string) {
  fireEvent.pointerDown(row, { pointerId: 1, pointerType: "touch", clientX: 10, clientY: 10 });
  const checkbox = await screen.findByRole("checkbox", { name: chosen }, { timeout: 2_000 });
  fireEvent.pointerUp(row, { pointerId: 1, pointerType: "touch", clientX: 10, clientY: 10 });
  fireEvent.click(row);
  return checkbox;
}

// chooseAction は、行を選び、その操作のメニューから1つを選ぶ。
async function chooseAction(name: string, action: string) {
  await userEvent.click(await screen.findByRole("button", { name }));
  await userEvent.click(screen.getByRole("button", { name: `Actions for ${name}` }));
  await userEvent.click(screen.getByRole("menuitem", { name: action }));
}

// queueDeletion は、edge の項目の削除を確認まで済ませ、転送に積む。終えるのは completeTransfers。
async function queueDeletion(name: string) {
  await chooseAction(name, "Delete");
  const confirmation = screen.getByRole("dialog", { name: "Delete 1 item from edge?" });
  await userEvent.click(within(confirmation).getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
}

async function completeTransfers() {
  for (const job of sftpTransferManager.getSnapshot()) await api.updateTransfer(job.id, "complete");
  await act(() => sftpTransferManager.reconcile());
}

// fileEntry と folderEntry は、ブラウザがドロップしたファイルとフォルダを渡すときの形（FileSystemEntry）。
const fileEntry = (name: string) => ({ isFile: true, isDirectory: false, name, file: (success: (file: File) => void) => success(new File(["x"], name)) });
const folderEntry = (name: string, children: unknown[]) => ({
  isFile: false, isDirectory: true, name,
  createReader: () => { let read = false; return { readEntries: (success: (entries: unknown[]) => void) => { success(read ? [] : children); read = true; } }; },
});

describe("SFTPPanel uploads", () => {
  beforeEach(async () => {
	resetSettingsForTests(settingsDocument({
	  state: { facts: { os: "linux" }, interface: { sftpQueueView: JSON.stringify({ collapsed: false, height: 224 }) } },
	}));
	await Promise.all(sftpTransferManager.getSnapshot().map((job) => sftpTransferManager.cancel(job.id)));
	await sftpTransferManager.clearFinished();
    vi.clearAllMocks();
    // 前のテストが答えさせた接続の試行（尋ねているホスト鍵、変わったホスト鍵）を、次のテストに残さない。
    api.connectionAttempt.mockReset();
    api.list.mockResolvedValue({ path: "/remote", entries: [] });
    api.readText.mockResolvedValue({
      entry: { name: "app.log", path: "/var/log/app.log", type: "file", size: 12, mode: "0644", modifiedAt: "", revision: "rev" },
      contents: "hello\n",
      revision: "rev",
    });
    permissions.plan.mockImplementation(async (_alias, selection) => ({
      revision: "permission-plan", selectionCount: selection.entries.length,
      files: selection.entries.filter((entry: { path: string }) => entry.path.endsWith(".txt")).length,
      directories: selection.entries.filter((entry: { path: string }) => !entry.path.endsWith(".txt")).length,
      skippedSymlinks: 0, options: selection.options, actionToken: "permission-token",
    }));
    permissions.apply.mockResolvedValue({ applied: 1, items: 1, complete: true });
    api.mkdir.mockResolvedValue(undefined);
    api.createEmptyFile.mockResolvedValue(undefined);
    api.rename.mockResolvedValue(undefined);
    api.directoryStats.mockResolvedValue({ path: "/remote/project", bytes: 0, files: 0, directories: 1, truncated: false });
    api.previewFile.mockRejectedValue(new ApiError("sftp_preview_type", 415, null));
	api.startUpload.mockImplementation(async ({ id, remotePath: path, size }: UploadStart) => ({ id, path, offset: 0, size, expectedRevision: "absent", completedRanges: [], parallelism: 1, chunkBytes: 32 << 20 }));
	api.appendUpload.mockImplementation(async ({ id, remotePath: path, total }: UploadChunk) => ({ id, path, offset: total, size: total, expectedRevision: "", completedRanges: [], parallelism: 1, chunkBytes: 32 << 20 }));
	api.completeUpload.mockResolvedValue(undefined);
	api.cancelUpload.mockResolvedValue(undefined);
    const server = new Map<string, Record<string, unknown>>();
    const allowedActions = (status: string): string[] => {
      if (status === "queued" || status === "running") return ["pause", "cancel"];
      if (status === "paused" || status === "reattach" || status === "needs_overwrite") return ["resume", "cancel"];
      if (status === "failed") return ["retry", "cancel"];
      return [];
    };
    api.createTransfer.mockImplementation(async (input: Record<string, unknown>) => {
      const existing = server.get(input.id as string);
      if (existing !== undefined) return existing;
      const created = { ...input, transferredBytes: 0, bytesPerSecond: 0, remainingSeconds: -1, status: "queued", allowedActions: ["pause", "cancel"], attempt: 1, reconnectAttempt: 0, reconnectAt: "", problem: "", expectedRevision: "", sourceFingerprint: "", overwrite: false, downloadRevision: "", downloadParts: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
      server.set(input.id as string, created);
      return created;
    });
    api.updateTransfer.mockImplementation(async (id: string, action: string, options: { transferredBytes?: number; problem?: string } = {}) => {
      const current = server.get(id) ?? {};
      const statuses: Record<string, string> = { start: "running", pause: "paused", resume: "queued", retry: "queued", cancel: "cancelled", complete: "completed", fail: "failed", needs_overwrite: "needs_overwrite" };
      const status = statuses[action] ?? current.status as string;
      const updated = { ...current, ...options, status, allowedActions: allowedActions(status), overwrite: action === "resume" && current.status === "needs_overwrite" ? true : current.overwrite, problem: action === "fail" ? options.problem ?? "sftp_failed" : current.problem ?? "" };
      server.set(id, updated);
      return updated;
    });
    api.streamDownload.mockResolvedValue({ bytes: 10, total: 10 });
    api.saveDownload.mockResolvedValue(null);
    api.completeUpload.mockImplementation(async ({ id, size }: UploadCompletion) => {
      const current = server.get(id);
      if (current !== undefined) server.set(id, { ...current, transferredBytes: size, status: "completed", allowedActions: [], remainingSeconds: 0 });
    });
    api.listTransfers.mockImplementation(async () => ({
      maxConcurrent: 2, clearCompletedAfterSeconds: 0, processingStopped: false,
      largeFileThresholdBytes: 100 << 20, largeFileParallelism: 4, largeFileChunkBytes: 32 << 20, speedLimitBytesPerSecond: 0, autoReconnect: false, maxReconnectAttempts: 0, jobs: [...server.values()],
    }));
    api.clearFinishedTransfers.mockImplementation(async () => {
      for (const [id, job] of server) if (job.status === "completed" || job.status === "cancelled") server.delete(id);
    });
  });

  it("uploads every dropped file separately and keeps per-file results", async () => {
    api.startUpload.mockImplementation(async ({ remotePath, size }: UploadStart) => {
      if (remotePath.endsWith("second.txt")) throw new Error("upload_failed");
      return { id: "one", path: remotePath, offset: 0, size, expectedRevision: "absent" };
    });
    render(<SFTPPanel aliases={["edge"]} />);
    expect(api.list).not.toHaveBeenCalled();
    await chooseHost("edge");
    await waitFor(() => expect(api.list).toHaveBeenCalledWith("edge", "", connecting));

    const first = new File(["alpha"], "first.txt", { type: "text/plain" });
    const second = new File(["beta"], "second.txt", { type: "text/plain" });
    fireEvent.drop(screen.getByLabelText("Upload files or folders to the current remote directory"), {
      dataTransfer: { files: [first, second] },
    });

    await waitFor(() => expect(api.startUpload).toHaveBeenCalledTimes(2));
    expect(api.startUpload).toHaveBeenCalledWith({ alias: "edge", id: expect.any(String), remotePath: "/remote/first.txt", size: first.size, sourceFingerprint: expect.stringMatching(/^tree-sha256:/), signal: expect.any(AbortSignal) });
    expect(api.startUpload).toHaveBeenCalledWith({ alias: "edge", id: expect.any(String), remotePath: "/remote/second.txt", size: second.size, sourceFingerprint: expect.stringMatching(/^tree-sha256:/), signal: expect.any(AbortSignal) });
    expect(await screen.findByText("Completed")).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: "Show details for second.txt" }));
    expect(await screen.findByText("The SFTP operation failed.")).toBeInTheDocument();
    expect(screen.getByText("Failed")).toBeInTheDocument();
    expect(screen.queryByText(/upload_failed/)).toBeNull();
  });

  it("says which VPN route the chosen host is reached through", async () => {
    render(<SFTPPanel aliases={["edge"]} hostVPN={new Map([["edge", "tundra"]])} />);

    expect(screen.queryByTitle(/goes through the VPN route/)).toBeNull();
    await chooseHost("edge");

    expect(await screen.findByTitle("This connection goes through the VPN route tundra.")).toBeVisible();
  });

  it("connects as soon as a host is chosen, without a further Connect", async () => {
    render(<SFTPPanel aliases={["edge"]} />);

    expect(screen.getByRole("button", { name: "Host" })).toHaveAttribute("data-value", "");
    expect(api.list).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Host" }));
    const label = await screen.findByText("edge", { selector: "span.font-medium" });
    await userEvent.click(label.closest("button")!);
    await waitFor(() => expect(api.list).toHaveBeenCalledWith("edge", "", connecting));
    expect(screen.queryByRole("button", { name: "Connect" })).not.toBeInTheDocument();
    expect(await screen.findByTestId("sftp-current-path")).toHaveAttribute("data-path", "/remote");
  });

  it("opens a terminal at the displayed remote directory", async () => {
    const onOpenTerminal = vi.fn();
    render(<SFTPPanel aliases={["edge"]} onOpenTerminal={onOpenTerminal} />);
    await chooseHost("edge");
    await waitFor(() => expect(api.list).toHaveBeenCalledWith("edge", "", connecting));

    await userEvent.click(screen.getByRole("button", { name: "Open Terminal here" }));

    expect(onOpenTerminal).toHaveBeenCalledWith("edge", "/remote");
  });

  it("shows a parent-directory row first and uses it instead of a separate up button", async () => {
    api.list.mockImplementation(async (_alias: string, path: string) => ({
      path: path === "" ? "/remote" : path,
      entries: path === "" ? [{ name: "project", path: "/remote/project", type: "directory", size: 0, mode: "0755", modifiedAt: "2026-08-24T10:00:00Z", revision: "rev" }] : [],
    }));
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");

    const table = await screen.findByRole("table");
    const rows = within(table).getAllByRole("row");
    expect(rows[1]).toHaveAccessibleName("Parent directory");
    expect(within(rows[1] as HTMLElement).getByText("..")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Up" })).not.toBeInTheDocument();

    await userEvent.click(within(rows[1] as HTMLElement).getByRole("button", { name: "Parent directory" }));
    await waitFor(() => expect(api.list).toHaveBeenCalledWith("edge", "/"));
  });

  it("navigates back, forward, home, and root without losing directory history", async () => {
    api.list.mockImplementation(async (_alias: string, requestedPath: string) => {
      const resolvedPath = requestedPath === "" ? "/home/edge" : requestedPath;
      return {
        path: resolvedPath,
        entries: resolvedPath === "/home/edge"
          ? [{ name: "project", path: "/home/edge/project", type: "directory", size: 0, mode: "0755", modifiedAt: "", revision: "project" }]
          : [],
      };
    });
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    await userEvent.dblClick(await screen.findByRole("button", { name: "project" }));
    await waitFor(() => expect(screen.getByTestId("sftp-current-path")).toHaveAttribute("data-path", "/home/edge/project"));

    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    await waitFor(() => expect(screen.getByTestId("sftp-current-path")).toHaveAttribute("data-path", "/home/edge"));
    expect(screen.getByRole("button", { name: "Forward" })).toBeEnabled();

    await userEvent.click(screen.getByRole("button", { name: "Forward" }));
    await waitFor(() => expect(screen.getByTestId("sftp-current-path")).toHaveAttribute("data-path", "/home/edge/project"));
    await userEvent.click(screen.getByRole("button", { name: "Folder actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Root directory" }));
    await waitFor(() => expect(screen.getByTestId("sftp-current-path")).toHaveAttribute("data-path", "/"));
    await userEvent.click(screen.getByRole("button", { name: "Folder actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Home directory" }));
    await waitFor(() => expect(screen.getByTestId("sftp-current-path")).toHaveAttribute("data-path", "/home/edge"));
    expect(api.list).toHaveBeenCalledWith("edge", "");
  });

  describe("名前の変更の［Undo］", () => {
    const project = { name: "project", path: "/remote/project", type: "directory", size: 0, mode: "0755", modifiedAt: "", revision: "project" };
    const old = { ...project, name: "old.txt", path: "/remote/old.txt", type: "file", revision: "old" };
    const mirageOnly = { ...old, name: "mirage.txt", path: "/remote/mirage.txt" };
    const currentPath = () => screen.getByTestId("sftp-current-path");

    async function renameOldToDiary() {
      await userEvent.click(await screen.findByRole("button", { name: "old.txt" }));
      await userEvent.click(screen.getByRole("button", { name: "Actions for old.txt" }));
      await userEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
      const dialog = screen.getByRole("dialog", { name: "Rename" });
      fireEvent.change(within(dialog).getByRole("textbox", { name: "New name" }), { target: { value: "diary.txt" } });
      await userEvent.click(within(dialog).getByRole("button", { name: "Rename" }));
    }

    // 押した［Undo］の応答を待たせ、応答を返す関数を返す。
    async function pressUndoAndHoldAnswer() {
      let answer: () => void = () => undefined;
      api.rename.mockImplementationOnce(() => new Promise<void>((resolve) => { answer = resolve; }));
      await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
      return () => act(async () => answer());
    }

    beforeEach(() => {
      api.list.mockImplementation(async (alias: string, path: string) => {
        if (alias === "mirage") return { path: "/remote", entries: [mirageOnly] };
        return path === "/remote/project" ? { path, entries: [] } : { path: "/remote", entries: [project, old] };
      });
    });

    it("取り消しを待つあいだに別のフォルダへ移ると、取り消しが終わっても移った先のフォルダを見せたままになる", async () => {
      render(<SFTPPanel aliases={["edge"]} showTransfers={false} />);
      await chooseHost("edge");
      await renameOldToDiary();
      const finishUndo = await pressUndoAndHoldAnswer();
      await userEvent.dblClick(screen.getByRole("button", { name: "project" }));
      await waitFor(() => expect(currentPath()).toHaveAttribute("data-path", "/remote/project"));
      api.list.mockClear();
      await finishUndo();

      expect(api.list).not.toHaveBeenCalled();
      expect(currentPath()).toHaveAttribute("data-path", "/remote/project");
    });

    it("取り消しを待つあいだに別の接続先へ切り替えると、取り消しが終わっても切り替えた先の一覧を見せたままになる", async () => {
      render(<SFTPPanel aliases={["edge", "mirage"]} showTransfers={false} />);
      await chooseHost("edge");
      await renameOldToDiary();
      const finishUndo = await pressUndoAndHoldAnswer();
      await chooseHost("mirage");
      await screen.findByRole("button", { name: "mirage.txt" });
      await finishUndo();

      expect(screen.getByRole("button", { name: "mirage.txt" })).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "old.txt" })).toBeNull();
    });

    it("検索結果からの取り消しを待つあいだに別の接続先へ切り替えると、元の接続先の検索をやり直さない", async () => {
      api.search.mockResolvedValue({ path: "/remote", query: "old", truncated: false, entries: [old] });
      render(<SFTPPanel aliases={["edge", "mirage"]} showTransfers={false} />);
      await chooseHost("edge");
      await userEvent.type(screen.getByRole("searchbox", { name: "Filter entries" }), "old{Enter}");
      await screen.findByText(/matches for/);
      await renameOldToDiary();
      const finishUndo = await pressUndoAndHoldAnswer();
      await chooseHost("mirage");
      await screen.findByRole("button", { name: "mirage.txt" });
      api.search.mockClear();
      await finishUndo();

      expect(api.search).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: "mirage.txt" })).toBeInTheDocument();
    });

    it("名前を変えたあとの読み直しを待つあいだに別の接続先へ切り替えると、切り替えた先には出ない", async () => {
      render(<SFTPPanel aliases={["edge", "mirage"]} showTransfers={false} />);
      await chooseHost("edge");
      await screen.findByRole("button", { name: "old.txt" });
      let deliverListing: () => void = () => undefined;
      api.list.mockImplementationOnce(() => new Promise((resolve) => {
        deliverListing = () => resolve({ path: "/remote", entries: [project, old] });
      }));
      await renameOldToDiary();
      await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2));
      await chooseHost("mirage");
      await screen.findByRole("button", { name: "mirage.txt" });
      await act(async () => deliverListing());

      expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
      expect(screen.getByRole("button", { name: "mirage.txt" })).toBeInTheDocument();
    });
  });

  it("filters the current directory without clearing hidden selections", async () => {
    api.list.mockResolvedValue({
      path: "/remote",
      entries: [
        { name: "alpha.txt", path: "/remote/alpha.txt", type: "file", size: 1, mode: "0644", modifiedAt: "", revision: "alpha" },
        { name: "beta.txt", path: "/remote/beta.txt", type: "file", size: 2, mode: "0644", modifiedAt: "", revision: "beta" },
      ],
    });
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    await screen.findByRole("button", { name: "alpha.txt" });

    await userEvent.type(screen.getByRole("searchbox", { name: "Filter entries" }), "alpha");
    expect(screen.getByRole("button", { name: "alpha.txt" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "beta.txt" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("checkbox", { name: "Select all entries" }));

    await userEvent.clear(screen.getByRole("searchbox", { name: "Filter entries" }));
    expect(screen.getByRole("checkbox", { name: "Select alpha.txt" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Select beta.txt" })).not.toBeChecked();
  });

  it("selects a compact row without opening it and opens it on double click", async () => {
    api.list.mockImplementation(async (_alias: string, path: string) => path === "/remote/project"
      ? { path, entries: [] }
      : { path: "/remote", entries: [{ name: "project", path: "/remote/project", type: "directory", size: 0, mode: "0755", modifiedAt: "2026-08-24T10:00:00Z", revision: "rev" }] });
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");

    const project = await screen.findByRole("button", { name: "project" });
    await userEvent.click(project);
    expect(project).toHaveAttribute("aria-pressed", "true");
    expect(api.list).not.toHaveBeenCalledWith("edge", "/remote/project");
    expect(screen.getByRole("button", { name: "Download" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Actions for project" })).toBeEnabled();

    await userEvent.dblClick(project);
    await waitFor(() => expect(api.list).toHaveBeenCalledWith("edge", "/remote/project"));
  });

  it("selects multiple entries with checkboxes and limits the batch action menu", async () => {
    api.list.mockResolvedValue({
      path: "/remote",
      entries: [
        { name: "project", path: "/remote/project", type: "directory", size: 0, mode: "0755", modifiedAt: "2026-08-24T10:00:00Z", revision: "dir" },
        { name: "notes.txt", path: "/remote/notes.txt", type: "file", size: 12, mode: "0644", modifiedAt: "2026-08-24T11:00:00Z", revision: "file" },
        { name: "link", path: "/remote/link", type: "symlink", size: 4, mode: "lrwxrwxrwx", modifiedAt: "", revision: "link" },
      ],
    });
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");

    await userEvent.click(await screen.findByRole("checkbox", { name: "Select project" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Select notes.txt" }));
    expect(screen.getByText(new RegExp("2 selected"))).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "Actions for 2 selected items" }));
    expect(screen.queryByRole("menuitem", { name: "Open folder" })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Change permissions" })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Rename" })).not.toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Change selected permissions" })).toBeEnabled();
    expect(screen.getByRole("menuitem", { name: "Download" })).toBeEnabled();
    expect(screen.getByRole("menuitem", { name: "Delete" })).toBeEnabled();
    await userEvent.keyboard("{Escape}");
    await userEvent.click(screen.getByRole("checkbox", { name: "Select link" }));
    await userEvent.click(screen.getByRole("button", { name: "Actions for 3 selected items" }));
    expect(screen.queryByRole("menuitem", { name: "Change selected permissions" })).not.toBeInTheDocument();
    expect(permissions.plan).not.toHaveBeenCalled();
  });

  it("requires confirmation for batch permissions and cancellation sends no changes", async () => {
    api.list.mockResolvedValue({ path: "/remote", entries: [
      { name: "project", path: "/remote/project", type: "directory", size: 0, mode: "drwxr-xr-x", modifiedAt: "", revision: "directory-revision" },
      { name: "notes.txt", path: "/remote/notes.txt", type: "file", size: 1, mode: "-rw-------", modifiedAt: "", revision: "file-revision" },
    ] });
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    await userEvent.click(await screen.findByRole("checkbox", { name: "Select project" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Select notes.txt" }));
    const openPermissions = async () => {
      await userEvent.click(screen.getByRole("button", { name: "Actions for 2 selected items" }));
      await userEvent.click(screen.getByRole("menuitem", { name: "Change selected permissions" }));
      return screen.getByRole("dialog", { name: "Change selected permissions" });
    };
    const cancelledForm = await openPermissions();
    await userEvent.click(within(cancelledForm).getByRole("button", { name: "Cancel" }));
    expect(permissions.plan).not.toHaveBeenCalled();
    const form = await openPermissions();
    expect(within(form).getByRole("textbox", { name: "File permissions (octal)" })).toHaveValue("644");
    expect(within(form).getByRole("textbox", { name: "Folder permissions (octal)" })).toHaveValue("755");
    await userEvent.click(within(form).getByRole("checkbox", { name: "Apply to folder contents recursively" }));
    await userEvent.click(within(form).getByRole("button", { name: "Review changes" }));
    const confirmation = await screen.findByRole("dialog", { name: "Confirm permission changes" });
    expect(within(confirmation).getByText("Selected: 2. Targets: 1 files and 1 folders.")).toBeVisible();
    expect(within(confirmation).getByText("Files: 644 / Folders: 755")).toBeVisible();
    expect(within(confirmation).getByText("Recursive: include folder contents.")).toBeVisible();
    expect(permissions.plan).toHaveBeenCalledWith("edge", {
      entries: [{ path: "/remote/project", expectedRevision: "directory-revision" }, { path: "/remote/notes.txt", expectedRevision: "file-revision" }],
      options: { fileMode: "644", directoryMode: "755", recursive: true },
    });
    expect(permissions.apply).not.toHaveBeenCalled();
    await userEvent.click(within(confirmation).getByRole("button", { name: "Cancel" }));
    expect(permissions.apply).not.toHaveBeenCalled();
  });

  it("displays partial permission changes and requires a fresh selection before another attempt", async () => {
    api.list.mockResolvedValue({ path: "/remote", entries: [
      { name: "first.txt", path: "/remote/first.txt", type: "file", size: 1, mode: "-rw-------", modifiedAt: "", revision: "first" },
      { name: "second.txt", path: "/remote/second.txt", type: "file", size: 1, mode: "-rw-------", modifiedAt: "", revision: "second" },
    ] });
    permissions.apply.mockResolvedValue({ applied: 1, items: 2, complete: false });
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    await userEvent.click(await screen.findByRole("checkbox", { name: "Select first.txt" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Select second.txt" }));
    await userEvent.click(screen.getByRole("button", { name: "Actions for 2 selected items" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Change selected permissions" }));
    await userEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Review changes" }));
    const confirmation = await screen.findByRole("dialog", { name: "Confirm permission changes" });
    await userEvent.click(within(confirmation).getByRole("button", { name: "Apply" }));
    expect(await within(confirmation).findByRole("alert")).toHaveTextContent("Stopped with 1 of 2 permission changes confirmed.");
    expect(within(confirmation).getByRole("button", { name: "Apply" })).toBeDisabled();
    expect(permissions.apply).toHaveBeenCalledTimes(1);
    await userEvent.click(within(confirmation).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("queues a duplicate beside the selected remote entry", async () => {
    api.list.mockResolvedValue({
      path: "/remote",
      entries: [{ name: "notes.txt", path: "/remote/notes.txt", type: "file", size: 12, mode: "0644", modifiedAt: "", revision: "file" }],
    });
    const addRemoteTransfers = vi.spyOn(sftpTransferManager, "addRemoteTransfers").mockResolvedValue(["copy-one"]);
    try {
      render(<ToastProvider><SFTPPanel aliases={["edge"]} /></ToastProvider>);
      await chooseHost("edge");
      await userEvent.click(await screen.findByRole("button", { name: "notes.txt" }));
      await userEvent.click(screen.getByRole("button", { name: "Actions for notes.txt" }));
      await userEvent.click(screen.getByRole("menuitem", { name: "Duplicate" }));

      const dialog = screen.getByRole("dialog", { name: "Duplicate" });
      const name = within(dialog).getByRole("textbox", { name: "New name" });
      expect(name).toHaveValue("notes.txt.copy");
      await userEvent.clear(name);
      await userEvent.type(name, "notes.backup");
      await userEvent.click(within(dialog).getByRole("button", { name: "Duplicate" }));

      await waitFor(() => expect(addRemoteTransfers).toHaveBeenCalledWith([{
        sourceAlias: "edge",
        sourcePath: "/remote/notes.txt",
        targetAlias: "edge",
        targetPath: "/remote/notes.backup",
        kind: "file",
        name: "notes.txt",
        totalBytes: 12,
      }], "copy"));
      // ダイアログを閉じると結果を書く場所が無いので、ジョブを積めたことを画面の下の知らせで伝える。
      expect(await screen.findByText("Copy of notes.txt added to the Transfer Manager.")).toBeVisible();
      expect(screen.queryByRole("dialog", { name: "Duplicate" })).not.toBeInTheDocument();
    } finally {
      addRemoteTransfers.mockRestore();
    }
  });

  it("queues selected remote entries for a move to an absolute directory", async () => {
    api.list.mockResolvedValue({
      path: "/remote",
      entries: [
        { name: "project", path: "/remote/project", type: "directory", size: 0, mode: "0755", modifiedAt: "", revision: "dir" },
        { name: "notes.txt", path: "/remote/notes.txt", type: "file", size: 12, mode: "0644", modifiedAt: "", revision: "file" },
      ],
    });
    const addRemoteTransfers = vi.spyOn(sftpTransferManager, "addRemoteTransfers").mockResolvedValue(["move-one", "move-two"]);
    try {
      render(<ToastProvider><SFTPPanel aliases={["edge"]} /></ToastProvider>);
      await chooseHost("edge");
      await userEvent.click(await screen.findByRole("checkbox", { name: "Select all entries" }));
      await userEvent.click(screen.getByRole("button", { name: "Actions for 2 selected items" }));
      await userEvent.click(screen.getByRole("menuitem", { name: "Move to folder" }));

      const dialog = screen.getByRole("dialog", { name: "Move to folder" });
      const destination = within(dialog).getByRole("textbox", { name: "Destination folder" });
      await userEvent.clear(destination);
      await userEvent.type(destination, "/archive");
      await userEvent.click(within(dialog).getByRole("button", { name: "Move" }));

      await waitFor(() => expect(addRemoteTransfers).toHaveBeenCalledWith([
        expect.objectContaining({ sourcePath: "/remote/project", targetPath: "/archive/project", kind: "folder" }),
        expect.objectContaining({ sourcePath: "/remote/notes.txt", targetPath: "/archive/notes.txt", kind: "file" }),
      ], "move"));
      expect(await screen.findByText("Move of 2 items added to the Transfer Manager.")).toBeVisible();
    } finally {
      addRemoteTransfers.mockRestore();
    }
  });

  it("moves selected entries to a folder typed from ~ after reading where it is", async () => {
    api.list.mockResolvedValue({
      path: "/remote",
      entries: [{ name: "notes.txt", path: "/remote/notes.txt", type: "file", size: 12, mode: "0644", modifiedAt: "", revision: "file" }],
    });
    const addRemoteTransfers = vi.spyOn(sftpTransferManager, "addRemoteTransfers").mockResolvedValue(["move-one"]);
    try {
      render(<SFTPPanel aliases={["edge"]} />);
      await chooseHost("edge");
      await userEvent.click(await screen.findByRole("checkbox", { name: "Select notes.txt" }));
      await userEvent.click(screen.getByRole("button", { name: "Actions for notes.txt" }));
      await userEvent.click(screen.getByRole("menuitem", { name: "Move to folder" }));
      const dialog = screen.getByRole("dialog", { name: "Move to folder" });
      const destination = within(dialog).getByRole("textbox", { name: "Destination folder" });
      api.list.mockResolvedValueOnce({ path: "/home/deploy/archive", entries: [] });
      await userEvent.clear(destination);
      await userEvent.type(destination, "~/archive");
      await userEvent.click(within(dialog).getByRole("button", { name: "Move" }));

      await waitFor(() => expect(addRemoteTransfers).toHaveBeenCalledWith([
        expect.objectContaining({ sourcePath: "/remote/notes.txt", targetPath: "/home/deploy/archive/notes.txt" }),
      ], "move"));
      expect(api.list).toHaveBeenLastCalledWith("edge", "~/archive");
    } finally {
      addRemoteTransfers.mockRestore();
    }
  });

  it("says a destination typed from ~user cannot be opened and moves nothing", async () => {
    api.list.mockResolvedValue({
      path: "/remote",
      entries: [{ name: "notes.txt", path: "/remote/notes.txt", type: "file", size: 12, mode: "0644", modifiedAt: "", revision: "file" }],
    });
    const addRemoteTransfers = vi.spyOn(sftpTransferManager, "addRemoteTransfers").mockResolvedValue(["move-one"]);
    try {
      render(<SFTPPanel aliases={["edge"]} />);
      await chooseHost("edge");
      await userEvent.click(await screen.findByRole("checkbox", { name: "Select notes.txt" }));
      await userEvent.click(screen.getByRole("button", { name: "Actions for notes.txt" }));
      await userEvent.click(screen.getByRole("menuitem", { name: "Move to folder" }));
      const dialog = screen.getByRole("dialog", { name: "Move to folder" });
      const destination = within(dialog).getByRole("textbox", { name: "Destination folder" });
      await userEvent.clear(destination);
      await userEvent.type(destination, "~deploy/archive");
      await userEvent.click(within(dialog).getByRole("button", { name: "Move" }));
      expect(within(dialog).getByText("Enter an absolute path beginning with / or a path beginning with ~/.")).toBeVisible();

      await userEvent.clear(destination);
      api.list.mockRejectedValueOnce(new ApiError("invalid_request", 400, null));
      await userEvent.type(destination, "~/../../outside");
      await userEvent.click(within(dialog).getByRole("button", { name: "Move" }));
      // 移動先を直してそのまま送り直せるよう、ダイアログは開いたままその中で伝える。
      expect(await within(dialog).findByText("Could not open the path. Enter an absolute path or one starting with ~/.")).toBeVisible();
      expect(within(dialog).getByRole("textbox", { name: "Destination folder" })).toHaveValue("~/../../outside");
      expect(addRemoteTransfers).not.toHaveBeenCalled();
    } finally {
      addRemoteTransfers.mockRestore();
    }
  });

  it("supports range/additive selection and copies selected names or full paths", async () => {
    api.list.mockResolvedValue({
      path: "/remote",
      entries: [
        { name: "alpha.txt", path: "/remote/alpha.txt", type: "file", size: 1, mode: "0644", modifiedAt: "", revision: "alpha" },
        { name: "beta.txt", path: "/remote/beta.txt", type: "file", size: 2, mode: "0644", modifiedAt: "", revision: "beta" },
        { name: "gamma.txt", path: "/remote/gamma.txt", type: "file", size: 3, mode: "0644", modifiedAt: "", revision: "gamma" },
      ],
    });
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");

    fireEvent.click(await screen.findByRole("button", { name: "alpha.txt" }));
    fireEvent.click(screen.getByRole("button", { name: "gamma.txt" }), { shiftKey: true });
    expect(screen.getByText(new RegExp("3 selected"))).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "beta.txt" }), { ctrlKey: true });
    expect(screen.getByText(new RegExp("2 selected"))).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "Actions for 2 selected items" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Copy names" }));
    expect(clipboard.writeText).toHaveBeenLastCalledWith("alpha.txt\ngamma.txt");

    await userEvent.click(screen.getByRole("button", { name: "Actions for 2 selected items" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Copy full paths" }));
    expect(clipboard.writeText).toHaveBeenLastCalledWith("/remote/alpha.txt\n/remote/gamma.txt");
  });

  it("copies the current directory and edits it from the empty breadcrumb area", async () => {
    render(<ToastProvider><SFTPPanel aliases={["edge"]} /></ToastProvider>);
    await chooseHost("edge");
    await userEvent.click(screen.getByRole("button", { name: "Folder actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Copy full path" }));
    expect(clipboard.writeText).toHaveBeenLastCalledWith("/remote");
    // メニューは閉じるので、コピーできたことは画面の下の知らせで伝える。
    expect(await screen.findByText("Copied.")).toBeVisible();
    fireEvent.click(screen.getByRole("navigation", { name: "Remote path" }));
    const input = screen.getByRole("textbox", { name: "Remote path" });
    expect(input).toHaveValue("/remote");
    await userEvent.clear(input);
    await userEvent.type(input, "/other{Enter}");
    await waitFor(() => expect(api.list).toHaveBeenCalledWith("edge", "/other"));
  });

  it("goes to a path typed from ~ and shows the absolute path the engine resolved", async () => {
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    api.list.mockResolvedValueOnce({ path: "/home/deploy/logs", entries: [] });
    fireEvent.click(screen.getByRole("navigation", { name: "Remote path" }));
    const input = screen.getByRole("textbox", { name: "Remote path" });
    await userEvent.clear(input);
    await userEvent.type(input, "~/logs{Enter}");
    await waitFor(() => expect(api.list).toHaveBeenLastCalledWith("edge", "~/logs"));
    expect(await screen.findByTestId("sftp-current-path")).toHaveAttribute("data-path", "/home/deploy/logs");
  });

  it("says the typed path cannot be opened instead of reporting a failed connection", async () => {
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    api.list.mockRejectedValueOnce(new ApiError("invalid_request", 400, null));
    fireEvent.click(screen.getByRole("navigation", { name: "Remote path" }));
    const input = screen.getByRole("textbox", { name: "Remote path" });
    await userEvent.clear(input);
    await userEvent.type(input, "logs{Enter}");
    expect(await screen.findByText("Could not open the path. Enter an absolute path or one starting with ~/.")).toBeVisible();
    expect(screen.queryByText("Could not connect.")).not.toBeInTheDocument();
    // The pane stays on the directory it showed, and the typed path can be corrected.
    expect(screen.getByRole("textbox", { name: "Remote path" })).toHaveValue("logs");
  });

  it("queues multiple selected entries after one confirmation and opens the queue", async () => {
    const addRemoteTransfers = vi.spyOn(sftpTransferManager, "addRemoteTransfers").mockResolvedValue(["delete-one", "delete-two"]);
    api.list.mockResolvedValue({
      path: "/remote",
      entries: [
        { name: "first.txt", path: "/remote/first.txt", type: "file", size: 1, mode: "0644", modifiedAt: "", revision: "first" },
        { name: "second.txt", path: "/remote/second.txt", type: "file", size: 2, mode: "0644", modifiedAt: "", revision: "second" },
      ],
    });
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    await userEvent.click(await screen.findByRole("checkbox", { name: "Select all entries" }));
    await userEvent.click(screen.getByRole("button", { name: "Actions for 2 selected items" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Delete" }));

    const dialog = screen.getByRole("dialog", { name: "Delete 2 items from edge?" });
    expect(dialog).toHaveTextContent("/remote/first.txt");
    expect(dialog).toHaveTextContent("/remote/second.txt");
    expect(dialog).toHaveTextContent("This cannot be undone.");
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(addRemoteTransfers).toHaveBeenCalledWith([
      expect.objectContaining({ sourceAlias: "edge", sourcePath: "/remote/first.txt", targetPath: "/remote/first.txt" }),
      expect.objectContaining({ sourceAlias: "edge", sourcePath: "/remote/second.txt", targetPath: "/remote/second.txt" }),
    ], "delete"));
    expect(screen.getByRole("button", { name: "Collapse Transfer Manager" })).toBeInTheDocument();
    addRemoteTransfers.mockRestore();
  });

  it("keeps the delete confirmation open and says why when no deletion could be queued", async () => {
    const addRemoteTransfers = vi.spyOn(sftpTransferManager, "addRemoteTransfers").mockRejectedValue(new Error("queue_unavailable"));
    api.list.mockResolvedValue({
      path: "/remote",
      entries: [{ name: "old.txt", path: "/remote/old.txt", type: "file", size: 1, mode: "0644", modifiedAt: "", revision: "old" }],
    });
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    const row = await screen.findByRole("button", { name: "old.txt" });
    await userEvent.click(row);
    fireEvent.keyDown(row, { key: "Delete" });

    const dialog = await screen.findByRole("dialog", { name: "Delete 1 item from edge?" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("The selected entries could not be deleted.");
    expect(screen.getByRole("dialog", { name: "Delete 1 item from edge?" })).toBe(dialog);
    addRemoteTransfers.mockRestore();
  });

  it("queues a deletion once even when the confirmation is pressed again while it is being queued", async () => {
    let finishQueueing: (ids: string[]) => void = () => undefined;
    const addRemoteTransfers = vi.spyOn(sftpTransferManager, "addRemoteTransfers").mockImplementation(
      () => new Promise<string[]>((resolve) => { finishQueueing = resolve; }),
    );
    api.list.mockResolvedValue({
      path: "/remote",
      entries: [{ name: "old.txt", path: "/remote/old.txt", type: "file", size: 1, mode: "0644", modifiedAt: "", revision: "old" }],
    });
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    const row = await screen.findByRole("button", { name: "old.txt" });
    await userEvent.click(row);
    fireEvent.keyDown(row, { key: "Delete" });

    const dialog = await screen.findByRole("dialog", { name: "Delete 1 item from edge?" });
    const confirm = within(dialog).getByRole("button", { name: "Delete" });
    fireEvent.click(confirm);
    fireEvent.click(confirm);

    expect(addRemoteTransfers).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveAttribute("aria-disabled", "true");
    finishQueueing(["delete-one"]);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Delete 1 item from edge?" })).not.toBeInTheDocument());
    addRemoteTransfers.mockRestore();
  });

  it("refreshes the current directory on demand", async () => {
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    api.list.mockClear();
    await userEvent.click(screen.getByRole("button", { name: "Refresh directory" }));
    await waitFor(() => expect(api.list).toHaveBeenCalledWith("edge", "/remote"));
  });

  it("opens the text editor as a modal without resizing the file list", async () => {
    api.list.mockResolvedValue({
      path: "/remote",
      entries: [{ name: "notes.txt", path: "/remote/notes.txt", type: "file", size: 12, mode: "0644", modifiedAt: "", revision: "rev" }],
    });
    api.readText.mockResolvedValue({
      entry: { name: "notes.txt", path: "/remote/notes.txt", type: "file", size: 12, mode: "0644", modifiedAt: "", revision: "rev" },
      contents: "hello\n",
      revision: "rev",
    });
    const { container } = render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    await userEvent.dblClick(await screen.findByRole("button", { name: "notes.txt" }));

    const details = await screen.findByRole("dialog", { name: "Details for notes.txt" });
    expect(within(details).getByText("/remote/notes.txt")).toBeVisible();
    await userEvent.click(within(details).getByRole("button", { name: "Edit file" }));

    const dialog = await screen.findByRole("dialog", { name: "edge:/remote/notes.txt" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(container.querySelector(".grid-cols-1")).not.toBeNull();
    expect(screen.getByRole("table")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: "edge:/remote/notes.txt" })).not.toBeInTheDocument();
  });

  it("opens a symlink as what it points to and names the target beside it", async () => {
    api.list.mockImplementation(async (_alias: string, requestedPath: string) => ({
      path: requestedPath === "" ? "/srv" : requestedPath,
      entries: requestedPath === "" || requestedPath === "/srv" ? [
        { name: "data-link", path: "/srv/data-link", type: "symlink", size: 4, mode: "lrwxrwxrwx", modifiedAt: "", revision: "l1", linkTarget: "data", targetType: "directory" },
        { name: "notes-link", path: "/srv/notes-link", type: "symlink", size: 2048, mode: "lrwxrwxrwx", modifiedAt: "", revision: "l2", linkTarget: "/srv/notes.txt", targetType: "file" },
        { name: "broken", path: "/srv/broken", type: "symlink", size: 7, mode: "lrwxrwxrwx", modifiedAt: "", revision: "l3", linkTarget: "missing" },
      ] : [],
    }));
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    const table = await screen.findByRole("table");
    expect(within(table).getByRole("row", { name: /data-link/ })).toHaveTextContent("data-link → data");
    expect(within(table).getByRole("row", { name: /notes-link/ })).toHaveTextContent("notes-link → /srv/notes.txt");
    expect(within(table).getByRole("row", { name: /notes-link/ })).toHaveTextContent("2.0 KiB");
    expect(within(table).getByRole("row", { name: /broken/ })).toHaveTextContent("broken → missing (not found)");

    // A link to a file opens like a file, with the target named and the edit action offered.
    await userEvent.dblClick(within(table).getByRole("button", { name: "notes-link" }));
    const details = await screen.findByRole("dialog", { name: "Details for notes-link" });
    expect(within(details).getByText("/srv/notes.txt")).toBeVisible();
    expect(within(details).getByRole("button", { name: "Edit file" })).toBeVisible();
    expect(within(details).getByRole("button", { name: "Download" })).toBeVisible();
    await userEvent.click(within(details).getByRole("button", { name: "Close" }));

    // A broken link can be inspected but neither edited nor downloaded.
    await userEvent.dblClick(within(table).getByRole("button", { name: "broken" }));
    const brokenDetails = await screen.findByRole("dialog", { name: "Details for broken" });
    expect(within(brokenDetails).getByText("missing (not found)")).toBeVisible();
    expect(within(brokenDetails).queryByRole("button", { name: "Edit file" })).not.toBeInTheDocument();
    expect(within(brokenDetails).queryByRole("button", { name: "Download" })).not.toBeInTheDocument();
    await userEvent.click(within(brokenDetails).getByRole("button", { name: "Close" }));

    // A link to a directory opens as that directory.
    await userEvent.dblClick(within(table).getByRole("button", { name: "data-link" }));
    await waitFor(() => expect(api.list).toHaveBeenCalledWith("edge", "/srv/data-link"));
    expect(screen.getByTestId("sftp-current-path")).toHaveAttribute("data-path", "/srv/data-link");
  });

  it("ignores a stale host listing that resolves after the current host", async () => {
    let resolveEdge: ((listing: { path: string; entries: never[] }) => void) | undefined;
    api.list.mockImplementation((alias: string) => {
      if (alias === "edge") {
        return new Promise((resolve) => { resolveEdge = resolve; });
      }
      return Promise.resolve({ path: "/current", entries: [] });
    });

    render(<SFTPPanel aliases={["edge", "mirage"]} />);
    await chooseHost("edge");
    await waitFor(() => expect(api.list).toHaveBeenCalledWith("edge", "", connecting));
    await chooseHost("mirage");
    await waitFor(() => expect(screen.getByTestId("sftp-current-path")).toHaveAttribute("data-path", "/current"));

    resolveEdge?.({ path: "/stale", entries: [] });
    await waitFor(() => expect(screen.getByTestId("sftp-current-path")).toHaveAttribute("data-path", "/current"));
    expect(screen.getByRole("button", { name: "Host" })).toHaveAttribute("data-value", "mirage");
  });

  it("clears old rows immediately and ignores a file read completed after a host switch", async () => {
    let resolveRead: ((file: {
      entry: { name: string; path: string; type: "file"; size: number; mode: string; modifiedAt: string; revision: string };
      contents: string;
      revision: string;
    }) => void) | undefined;
    api.list.mockImplementation(async (alias: string) => alias === "edge"
      ? {
          path: "/edge",
          entries: [{ name: "old.txt", path: "/edge/old.txt", type: "file", size: 3, mode: "0644", modifiedAt: "", revision: "old" }],
        }
      : { path: "/mirage", entries: [] });
    api.readText.mockImplementation(() => new Promise((resolve) => { resolveRead = resolve; }));

    render(<SFTPPanel aliases={["edge", "mirage"]} />);
    await chooseHost("edge");
    await userEvent.dblClick(await screen.findByRole("button", { name: "old.txt" }));
    const details = await screen.findByRole("dialog", { name: "Details for old.txt" });
    await userEvent.click(within(details).getByRole("button", { name: "Edit file" }));
    await waitFor(() => expect(api.readText).toHaveBeenCalledWith("edge", "/edge/old.txt"));

    await chooseHost("mirage");
    expect(screen.queryByRole("button", { name: "old.txt" })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("sftp-current-path")).toHaveAttribute("data-path", "/mirage"));

    resolveRead?.({
      entry: { name: "old.txt", path: "/edge/old.txt", type: "file", size: 3, mode: "0644", modifiedAt: "", revision: "old" },
      contents: "old",
      revision: "old",
    });
    await waitFor(() => expect(screen.queryByText("/edge/old.txt")).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Host" })).toHaveAttribute("data-value", "mirage");
  });

  it("opens the parent directory requested by a terminal path action", async () => {
    const handled = vi.fn();
    render(<SFTPPanel aliases={["edge"]} target={{ alias: "edge", path: "/var/log/app.log", action: "browse", request: 1 }} onTargetHandled={handled} />);

    await waitFor(() => expect(api.list).toHaveBeenCalledWith("edge", "/var/log", connecting));
    expect(handled).toHaveBeenCalledWith(1);
    expect(screen.getByRole("button", { name: "Host" })).toHaveAttribute("data-value", "edge");
    expect(screen.getByTestId("sftp-current-path")).toHaveAttribute("data-path", "/remote");
  });

  it("opens a terminal-linked remote file in the editor", async () => {
    api.list.mockResolvedValue({
      path: "/var/log",
      entries: [{ name: "app.log", path: "/var/log/app.log", type: "file", size: 12, mode: "0644", modifiedAt: "", revision: "rev" }],
    });

    render(<SFTPPanel aliases={["edge"]} target={{ alias: "edge", path: "/var/log/app.log", action: "edit", request: 2 }} />);

    await waitFor(() => expect(api.readText).toHaveBeenCalledWith("edge", "/var/log/app.log"));
  });

  it("enters a remote directory selected from a terminal link", async () => {
    api.list.mockImplementation(async (_alias: string, path: string) => path === "/var"
      ? { path, entries: [{ name: "log", path: "/var/log", type: "directory", size: 0, mode: "0755", modifiedAt: "", revision: "rev" }] }
      : { path, entries: [] });

    render(<SFTPPanel aliases={["edge"]} target={{ alias: "edge", path: "/var/log", action: "browse", request: 5 }} />);

    // SSH 接続を開くのは親フォルダの一覧だけ。リンク先のフォルダは、つながった接続で読む。
    await waitFor(() => expect(api.list).toHaveBeenCalledWith("edge", "/var/log"));
    expect(api.list).toHaveBeenCalledWith("edge", "/var", connecting);
    expect(screen.getByTestId("sftp-current-path")).toHaveAttribute("data-path", "/var/log");
  });

  it("queues a terminal-linked remote file for download", async () => {
    api.list.mockResolvedValue({
      path: "/var/log",
      entries: [{ name: "app.log", path: "/var/log/app.log", type: "file", size: 12, mode: "0644", modifiedAt: "", revision: "rev" }],
    });
    const addDownload = vi.spyOn(sftpTransferManager, "addDownload").mockResolvedValue("download-one");

    render(<SFTPPanel aliases={["edge"]} target={{ alias: "edge", path: "/var/log/app.log", action: "download", request: 3 }} />);

    await waitFor(() => expect(addDownload).toHaveBeenCalledWith({ alias: "edge", remotePath: "/var/log/app.log", kind: "file", totalBytes: 12 }));
    addDownload.mockRestore();
  });

  it("queues an engine-side get when the local pane supplies its path", async () => {
    api.list.mockResolvedValue({
      path: "/var/log",
      entries: [{ name: "app.log", path: "/var/log/app.log", type: "file", size: 12, mode: "0644", modifiedAt: "", revision: "rev" }],
    });
    const queue = vi.spyOn(sftpTransferManager, "addRemoteTransfers").mockResolvedValue(["get-one"]);
    try {
      render(<SFTPPanel aliases={["edge"]} counterpart={{ alias: localHostAlias, path: "/home/edge" }} target={{ alias: "edge", path: "/var/log/app.log", action: "download", request: 3 }} />);
      await waitFor(() => expect(queue).toHaveBeenCalledWith([
        expect.objectContaining({ sourcePath: "/var/log/app.log", targetPath: "/home/edge/app.log" }),
      ], "get"));
    } finally { queue.mockRestore(); }
  });

  it("says why a terminal-linked entry of a kind that cannot be downloaded does not download", async () => {
    api.list.mockResolvedValue({
      path: "/var/log",
      entries: [{ name: "latest.log", path: "/var/log/latest.log", type: "symlink", linkTarget: "gone.log", size: 8, mode: "0777", modifiedAt: "", revision: "rev" }],
    });
    const addDownload = vi.spyOn(sftpTransferManager, "addDownload").mockResolvedValue("download-one");
    try {
      render(<SFTPPanel aliases={["pelican"]} target={{ alias: "pelican", path: "/var/log/latest.log", action: "download", request: 5 }} />);
      expect(await screen.findByText(/^Not downloaded \(1\)/)).toHaveTextContent("latest.log");
      expect(addDownload).not.toHaveBeenCalled();
    } finally { addDownload.mockRestore(); }
  });

  it("rejects a terminal path action for an unknown host before connecting", async () => {
    render(<SFTPPanel aliases={["edge"]} target={{ alias: "missing", path: "/etc/hosts", action: "browse", request: 4 }} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("This terminal link is no longer available.");
    expect(api.list).not.toHaveBeenCalled();
  });

  it("hides the notice of a failure on request", async () => {
    render(<SFTPPanel aliases={["edge"]} target={{ alias: "missing", path: "/etc/hosts", action: "browse", request: 4 }} />);

    await userEvent.click(within(await screen.findByRole("alert")).getByRole("button", { name: "Hide this notice" }));

    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the stage and connection log while connecting, and keeps the log with the reason when it fails", async () => {
    let failConnection: (reason: unknown) => void = () => undefined;
    api.list.mockImplementationOnce(() => new Promise((_, reject) => { failConnection = reject; }));
    const authenticating = { phase: "authenticating", alias: "edge", hostName: "edge.example", user: "deploy", hop: 1, hops: 1 };
    api.connectionAttempt.mockResolvedValue({ progress: authenticating, log: ["[sshc][debug1] 接続先：edge"], finished: false });
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");

    expect(await screen.findByText("authenticating with edge", {}, { timeout: 2000 })).toBeVisible();
    expect(screen.getByLabelText("Connection log")).toHaveTextContent("[sshc][debug1] 接続先：edge");
    const attempt = (api.list.mock.calls[0]?.[2] as { attempt: string }).attempt;
    expect(api.connectionAttempt).toHaveBeenCalledWith("edge", attempt);

    api.connectionAttempt.mockResolvedValue({
      progress: authenticating, log: ["[sshc][debug1] 接続先：edge", "sshc: ssh: handshake failed"], finished: true,
    });
    failConnection(new ApiError("sftp_failed", 502, null));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not connect.");
    expect(screen.getByLabelText("Connection log")).toHaveTextContent("sshc: ssh: handshake failed");
  });

  describe("a host whose key known_hosts does not have", () => {
    const fingerprint = "SHA256:ZncdGvxXvUJOYNkbZuT4Ew+KkguCa24nYGfahfgoh+E";
    const checkingKey = { phase: "host_key", alias: "edge", hostName: "edge.example", user: "deploy", hop: 1, hops: 1 };
    const asking = { progress: checkingKey, hostKeyQuestion: { alias: "edge", hostName: "edge.example", keyType: "ssh-ed25519", fingerprint }, log: [], finished: false };
    const authenticating = { progress: { ...checkingKey, phase: "authenticating" }, log: [], finished: false };

    it("asks about the key in the tab, as the terminal does, and lists once it is accepted", async () => {
      let finishListing: (listing: unknown) => void = () => undefined;
      api.list.mockImplementationOnce(() => new Promise((resolve) => { finishListing = resolve; }));
      api.connectionAttempt.mockResolvedValue(asking);
      api.answerHostKey.mockImplementation(async () => {
        api.connectionAttempt.mockResolvedValue(authenticating);
        return authenticating;
      });
      render(<SFTPPanel aliases={["edge"]} />);
      await chooseHost("edge");

      const card = await screen.findByRole("region", { name: "Check the host key of edge" }, { timeout: 2000 });
      expect(card).toHaveTextContent("First connection to this host");
      expect(card).toHaveTextContent(`ED25519 ${fingerprint}`);
      // The card, not Connect, takes the focus: an Enter typed for something else does not trust the key.
      // カードは表示されたあとのeffectでフォーカスを取るので、見つけた時点ではまだ移っていないことがある。
      await waitFor(() => expect(card).toHaveFocus());
      await userEvent.click(within(card).getByRole("button", { name: "Connect" }));
      const attempt = (api.list.mock.calls[0]?.[2] as { attempt: string }).attempt;
      expect(api.answerHostKey).toHaveBeenCalledExactlyOnceWith("edge", attempt, { fingerprint, accept: true });
      await waitFor(() => expect(screen.queryByRole("region", { name: "Check the host key of edge" })).not.toBeInTheDocument());

      finishListing({ path: "/remote", entries: [] });
      expect(await screen.findByTestId("sftp-current-path")).toHaveAttribute("data-path", "/remote");
    });

    it("says the key was not trusted when the person declines it, and keeps the log", async () => {
      let failListing: (reason: unknown) => void = () => undefined;
      api.list.mockImplementationOnce(() => new Promise((_, reject) => { failListing = reject; }));
      api.connectionAttempt.mockResolvedValue(asking);
      api.answerHostKey.mockImplementation(async () => {
        api.connectionAttempt.mockResolvedValue({ ...authenticating, log: ["sshc: ssh: handshake failed: this host is not in known_hosts; its host key was not trusted"], finished: true });
        failListing(new ApiError("host_key_declined", 502, null));
        return null;
      });
      render(<SFTPPanel aliases={["edge"]} />);
      await chooseHost("edge");

      const card = await screen.findByRole("region", { name: "Check the host key of edge" }, { timeout: 2000 });
      await userEvent.click(within(card).getByRole("button", { name: "Cancel" }));
      expect(api.answerHostKey).toHaveBeenCalledWith("edge", expect.any(String), { fingerprint, accept: false });
      expect(await screen.findByRole("alert")).toHaveTextContent("The host key was not trusted, so sshc did not connect.");
      // The English reason stays in the connection log, not on the screen's own line.
      expect(screen.getByLabelText("Connection log")).toHaveTextContent("its host key was not trusted");
    });

    it("ends the listing still waiting on the question when the tab moves to another host", async () => {
      let signal: AbortSignal | undefined;
      api.list.mockImplementationOnce((_alias: string, _path: string, options: { signal: AbortSignal }) => {
        signal = options.signal;
        return new Promise(() => undefined);
      });
      api.connectionAttempt.mockResolvedValue(asking);
      render(<SFTPPanel aliases={["edge", "db"]} />);
      await chooseHost("edge");
      await screen.findByRole("region", { name: "Check the host key of edge" }, { timeout: 2000 });

      await chooseHost("db");
      expect(signal?.aborted).toBe(true);
    });

    it("says a changed key is refused, in the terminal's words, without asking", async () => {
      api.list.mockRejectedValueOnce(new ApiError("host_key_changed", 502, null));
      render(<SFTPPanel aliases={["edge"]} />);
      await chooseHost("edge");

      expect(await screen.findByRole("alert")).toHaveTextContent("The host key changed. Compare the saved key with the one offered now before connecting again.");
      expect(screen.queryByRole("region", { name: "Check the host key of edge" })).not.toBeInTheDocument();
    });

    it("shows the changed key next to the saved one, and connects again once the old key is removed", async () => {
      const deleteKnownHosts = vi.spyOn(knownHostsApi, "deleteKnownHosts").mockResolvedValue({ changed: true, transactionId: "removed" });
      const hostKeyChange = {
        alias: "edge", hostName: "edge.example", keyType: "ssh-ed25519", fingerprint,
        savedKeys: [{ path: "/home/ops/.ssh/known_hosts", line: 4, digest: "sha256:line", hosts: ["edge.example"], hashed: false, keyType: "ssh-ed25519", fingerprint: "SHA256:saved", deletable: true }],
      };
      api.list.mockRejectedValueOnce(new ApiError("host_key_changed", 502, null));
      api.connectionAttempt.mockResolvedValue({ log: [], finished: true, hostKeyChange });
      render(<SFTPPanel aliases={["edge"]} />);
      await chooseHost("edge");

      const card = await screen.findByRole("region", { name: "The host key of edge changed" });
      expect(card).toHaveTextContent(`ED25519 ${fingerprint}`);
      expect(card).toHaveTextContent("ED25519 SHA256:saved");
      expect(deleteKnownHosts).not.toHaveBeenCalled();

      api.list.mockResolvedValueOnce({ path: "/remote", entries: [] });
      await userEvent.click(within(card).getByRole("button", { name: "Remove old key and reconnect" }));
      expect(deleteKnownHosts).toHaveBeenCalledExactlyOnceWith([{ line: 4, digest: "sha256:line" }], "/home/ops/.ssh/known_hosts");
      expect(await screen.findByTestId("sftp-current-path")).toHaveAttribute("data-path", "/remote");
      expect(card).not.toBeInTheDocument();
    });
  });

  it("shows a friendly inline message when SFTP cannot connect", async () => {
    api.list.mockRejectedValueOnce(new ApiError("sftp_failed", 502, null));
    render(<SFTPPanel aliases={["mirage"]} />);

    await chooseHost("mirage");

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not connect.");
    expect(screen.queryByText("sftp_failed")).not.toBeInTheDocument();
  });

  it("says a directory could not be opened for lack of permission instead of showing the code", async () => {
    api.list.mockRejectedValueOnce(new ApiError("sftp_permission_denied", 403, null));
    render(<SFTPPanel aliases={["mirage"]} />);

    await chooseHost("mirage");

    expect(await screen.findByRole("alert")).toHaveTextContent("Permission denied. Check the permissions on the host.");
    expect(screen.queryByText(/sftp_permission_denied/)).not.toBeInTheDocument();
  });

  it("says why the VPN route could not reach the host, in the VPN screen's words", async () => {
    api.list.mockRejectedValueOnce(new ApiError("vpn_target_failed", 502, {
      code: "vpn_target_failed",
      message: "request rejected",
      reason: "target_unreachable",
    }));
    render(<SFTPPanel aliases={["mirage"]} />);

    await chooseHost("mirage");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The destination could not be reached through the VPN. The destination did not answer or refused the connection. Check HostName and Port.",
    );
    expect(screen.queryByText("Could not connect.")).not.toBeInTheDocument();
  });

  it("sorts remote entries by every data column", async () => {
    api.list.mockResolvedValue({
      path: "/remote",
      entries: [
        { name: "zeta", path: "/remote/zeta", type: "file", size: 2, mode: "0600", modifiedAt: "", revision: "z" },
        { name: "alpha", path: "/remote/alpha", type: "file", size: 10, mode: "0600", modifiedAt: "", revision: "a" },
      ],
    });
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    await screen.findByRole("button", { name: "alpha" });

    const table = screen.getByRole("table");
    expect(within(table).getAllByRole("row")[2]).toHaveTextContent("alpha");
    await userEvent.click(within(table).getByRole("button", { name: /Size.*sort ascending/ }));
    expect(within(table).getAllByRole("row")[2]).toHaveTextContent("zeta");
    await userEvent.click(within(table).getByRole("button", { name: /Size.*sort descending/ }));
    expect(within(table).getAllByRole("row")[2]).toHaveTextContent("alpha");
  });

  it("keeps the type header and values on one line in a scrollable table", async () => {
    api.list.mockResolvedValue({
      path: "/remote",
      entries: [
        { name: "project", path: "/remote/project", type: "directory", size: 0, mode: "0755", modifiedAt: "2026-08-24T10:00:00Z", revision: "r1" },
      ],
    });
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");

    const table = await screen.findByRole("table");
    expect(table).toHaveClass("min-w-[44rem]");
    expect(within(table).getByRole("columnheader", { name: /Type/ }))
      .toHaveClass("whitespace-nowrap");
    expect(within(table).getByText("Folder")).toHaveClass("whitespace-nowrap");
  });

  it("creates an empty file without routing it through an upload picker", async () => {
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");

    await userEvent.click(screen.getByRole("button", { name: "Create or upload" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "New empty file" }));
    const dialog = screen.getByRole("dialog", { name: "New empty file" });
    await userEvent.type(within(dialog).getByRole("textbox", { name: "File name" }), "ready.txt");
    await userEvent.click(within(dialog).getByRole("button", { name: "New empty file" }));

    await waitFor(() => expect(api.createEmptyFile).toHaveBeenCalledWith("edge", "/remote/ready.txt"));
    expect(api.list).toHaveBeenCalledTimes(2);
    expect(api.startUpload).not.toHaveBeenCalled();
  });

  it("omits excluded folder files before creating their directories or registering uploads", async () => {
    const rules = vi.spyOn(sftpTransferManager, "getExcludePatterns").mockReturnValue([".git", "*.log"]);
    const { container } = render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    const files = ["project/src/main.go", "project/.git/config", "project/src/debug.log"].map((relativePath) => {
      const file = new File(["contents"], relativePath.split("/").at(-1)!);
      Object.defineProperty(file, "webkitRelativePath", { value: relativePath });
      return file;
    });
    fireEvent.change(container.querySelector<HTMLInputElement>('input[webkitdirectory]')!, { target: { files } });
    await waitFor(() => expect(api.startUpload).toHaveBeenCalledTimes(1));
    expect(api.startUpload.mock.calls[0]?.[0].remotePath).toBe("/remote/project/src/main.go");
    expect(api.mkdir.mock.calls).toEqual([["edge", "/remote/project"], ["edge", "/remote/project/src"]]);
    expect(screen.getByText("Omitting 2 matching entries, including their folder contents.")).toBeInTheDocument();
    rules.mockRestore();
  });

  describe("files whose names the remote side cannot take", () => {
    // ブラウザは、名前に改行や \\ を含むファイルも、普通のファイルと同じように渡す。
    const lineBreakName = "line\nbreak.txt";
    const backslashName = "back\\slash.txt";

    it("are named after a file choice, while the others are uploaded", async () => {
      const { container } = render(<SFTPPanel aliases={["edge"]} />);
      await chooseHost("edge");
      const files = ["good.txt", lineBreakName, backslashName].map((name) => new File(["x"], name));
      fireEvent.change(container.querySelectorAll<HTMLInputElement>('input[type="file"]')[0]!, { target: { files } });
      const notice = await screen.findByText(/^Not uploaded \(2\)/);
      expect(notice).toHaveTextContent("line\u240abreak.txt");
      expect(notice).toHaveTextContent(backslashName);
      await waitFor(() => expect(api.startUpload).toHaveBeenCalledOnce());
      expect(api.startUpload.mock.calls[0]?.[0].remotePath).toBe("/remote/good.txt");
    });

    it("are named even when nothing else was dropped", async () => {
      render(<SFTPPanel aliases={["edge"]} />);
      await chooseHost("edge");
      fireEvent.drop(screen.getByLabelText("Upload files or folders to the current remote directory"), {
        dataTransfer: { files: [new File(["x"], backslashName)] },
      });
      expect(await screen.findByText(/^Not uploaded \(1\)/)).toHaveTextContent(backslashName);
      expect(api.startUpload).not.toHaveBeenCalled();
    });

    it("are named with their folder when a folder is dropped, next to the count of excluded entries", async () => {
      const rules = vi.spyOn(sftpTransferManager, "getExcludePatterns").mockReturnValue(["*.log"]);
      render(<SFTPPanel aliases={["edge"]} />);
      await chooseHost("edge");
      const project = folderEntry("project", [fileEntry("main.go"), fileEntry("debug.log"), fileEntry(backslashName), folderEntry(lineBreakName, [fileEntry("inside.txt")])]);
      fireEvent.drop(screen.getByLabelText("Upload files or folders to the current remote directory"), {
        dataTransfer: { items: [{ webkitGetAsEntry: () => project }], files: [] },
      });
      const notice = await screen.findByText(/^Not uploaded \(2\)/);
      expect(notice).toHaveTextContent(`project/${backslashName}`);
      expect(notice).toHaveTextContent("project/line\u240abreak.txt");
      expect(screen.getByText("Omitting 1 matching entries, including their folder contents.")).toBeInTheDocument();
      await waitFor(() => expect(api.startUpload).toHaveBeenCalledOnce());
      rules.mockRestore();
    });

    it("are listed up to a few names, with the count of the rest", async () => {
      const { container } = render(<SFTPPanel aliases={["edge"]} />);
      await chooseHost("edge");
      const files = Array.from({ length: 5 }, (_, index) => new File(["x"], `a\\${index}.txt`));
      fireEvent.change(container.querySelectorAll<HTMLInputElement>('input[type="file"]')[0]!, { target: { files } });
      const notice = await screen.findByText(/^Not uploaded \(5\)/);
      expect(notice).toHaveTextContent("a\\2.txt, and 2 more");
      expect(notice).not.toHaveTextContent("a\\3.txt");
    });
  });

  it("preserves folder paths and creates parent directories before upload", async () => {
    const { container } = render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    await waitFor(() => expect(api.list).toHaveBeenCalled());
    const nested = new File(["nested"], "file.txt");
    Object.defineProperty(nested, "webkitRelativePath", { value: "project/config/file.txt" });
    const picker = container.querySelector<HTMLInputElement>('input[webkitdirectory]');
    expect(picker).not.toBeNull();
    fireEvent.change(picker as HTMLInputElement, { target: { files: [nested] } });

    await waitFor(() => expect(api.startUpload).toHaveBeenCalledTimes(1));
    expect(api.mkdir.mock.calls).toEqual([
      ["edge", "/remote/project"],
      ["edge", "/remote/project/config"],
    ]);
    expect(api.startUpload).toHaveBeenCalledWith({ alias: "edge", id: expect.any(String), remotePath: "/remote/project/config/file.txt", size: nested.size, sourceFingerprint: expect.stringMatching(/^tree-sha256:/), signal: expect.any(AbortSignal) });
  });

  it("rejects queue overflow before creating remote directories and always releases the busy state", async () => {
    const reserve = vi.spyOn(sftpTransferManager, "reserveUploads")
      .mockImplementationOnce(() => { throw new Error("sftp_transfer_limit"); });
    const { container } = render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    await waitFor(() => expect(api.list).toHaveBeenCalled());
    const nested = new File(["nested"], "file.txt");
    Object.defineProperty(nested, "webkitRelativePath", { value: "project/file.txt" });
    const folderPicker = container.querySelector<HTMLInputElement>('input[webkitdirectory]');
    fireEvent.change(folderPicker as HTMLInputElement, { target: { files: [nested] } });

    expect(await screen.findByText(/The transfer limit has been reached/)).toBeVisible();
    expect(screen.queryByText("sftp_transfer_limit")).toBeNull();
    expect(api.mkdir).not.toHaveBeenCalled();
    const plain = new File(["plain"], "plain.txt");
    const filePicker = container.querySelectorAll<HTMLInputElement>('input[type="file"]')[0];
    fireEvent.change(filePicker as HTMLInputElement, { target: { files: [plain] } });
    await waitFor(() => expect(api.startUpload).toHaveBeenCalledOnce());
    reserve.mockRestore();
  });

  it("says how many files were chosen and how many the queue takes, when one choice alone is too many", async () => {
    const { container } = render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    await waitFor(() => expect(api.list).toHaveBeenCalled());
    const files = Array.from({ length: 201 }, (_, index) => {
      const file = new File(["x"], `f${index}.txt`);
      Object.defineProperty(file, "webkitRelativePath", { value: `project/f${index}.txt` });
      return file;
    });
    fireEvent.change(container.querySelector<HTMLInputElement>('input[webkitdirectory]')!, { target: { files } });

    // 1回で上限を超えているので、転送が終わるのを待っても追加できない。
    expect(await screen.findByText(/up to 200 .* 201 /)).toBeVisible();
    expect(screen.queryByText(/Try again after some transfers finish/)).toBeNull();
    expect(api.mkdir).not.toHaveBeenCalled();
  });

  it("asks before retrying an existing remote file with overwrite enabled", async () => {
    api.startUpload.mockRejectedValueOnce(new ApiError("sftp_exists", 409, null)).mockImplementationOnce(async ({ id, remotePath: path, size }: UploadStart) => ({ id, path, offset: 0, size, expectedRevision: "meta" }));
    const { container } = render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    await waitFor(() => expect(api.list).toHaveBeenCalled());
    const file = new File(["replacement"], "existing.txt");
    const picker = container.querySelectorAll<HTMLInputElement>('input[type="file"]')[0];
    fireEvent.change(picker as HTMLInputElement, { target: { files: [file] } });

    expect(await screen.findByText("Confirm overwrite")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Overwrite" }));
    await waitFor(() => expect(api.startUpload).toHaveBeenCalledTimes(2));
    expect(api.startUpload).toHaveBeenLastCalledWith({ alias: "edge", id: expect.any(String), remotePath: "/remote/existing.txt", size: file.size, sourceFingerprint: expect.stringMatching(/^tree-sha256:/), signal: expect.any(AbortSignal) });
  });

  it("moves the row cursor with the arrow keys, Home and End while selecting the row it lands on", async () => {
    api.list.mockResolvedValue({
      path: "/remote",
      entries: [
        { name: "alpha.txt", path: "/remote/alpha.txt", type: "file", size: 1, mode: "0644", modifiedAt: "", revision: "alpha" },
        { name: "beta.txt", path: "/remote/beta.txt", type: "file", size: 2, mode: "0644", modifiedAt: "", revision: "beta" },
        { name: "gamma.txt", path: "/remote/gamma.txt", type: "file", size: 3, mode: "0644", modifiedAt: "", revision: "gamma" },
      ],
    });
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    const alpha = await screen.findByRole("button", { name: "alpha.txt" });
    alpha.focus();

    fireEvent.keyDown(alpha, { key: "ArrowDown" });
    expect(screen.getByRole("button", { name: "beta.txt" })).toHaveFocus();
    expect(screen.getByText("Selected: beta.txt")).toBeVisible();

    fireEvent.keyDown(screen.getByRole("button", { name: "beta.txt" }), { key: "End" });
    expect(screen.getByRole("button", { name: "gamma.txt" })).toHaveFocus();
    expect(screen.getByText("Selected: gamma.txt")).toBeVisible();

    fireEvent.keyDown(screen.getByRole("button", { name: "gamma.txt" }), { key: "ArrowUp", shiftKey: true });
    expect(screen.getByText(new RegExp("2 selected"))).toBeVisible();

    fireEvent.keyDown(screen.getByRole("button", { name: "beta.txt" }), { key: "Home" });
    expect(screen.getByRole("button", { name: "Parent directory" })).toHaveFocus();

    fireEvent.keyDown(screen.getByRole("button", { name: "Parent directory" }), { key: "ArrowDown" });
    expect(screen.getByRole("button", { name: "alpha.txt" })).toHaveFocus();
    expect(screen.getByText("Selected: alpha.txt")).toBeVisible();
  });

  it("toggles selection with Space, opens with Enter and clears the selection with Escape", async () => {
    api.list.mockImplementation(async (_alias: string, path: string) => path === "/remote/project"
      ? { path, entries: [] }
      : {
          path: "/remote",
          entries: [
            { name: "project", path: "/remote/project", type: "directory", size: 0, mode: "0755", modifiedAt: "", revision: "dir" },
            { name: "notes.txt", path: "/remote/notes.txt", type: "file", size: 4, mode: "0644", modifiedAt: "", revision: "file" },
          ],
        });
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    const project = await screen.findByRole("button", { name: "project" });
    project.focus();

    fireEvent.keyDown(project, { key: " " });
    expect(screen.getByRole("checkbox", { name: "Select project" })).toBeChecked();
    expect(api.list).not.toHaveBeenCalledWith("edge", "/remote/project");

    fireEvent.keyDown(project, { key: "Escape" });
    expect(screen.getByRole("checkbox", { name: "Select project" })).not.toBeChecked();

    fireEvent.keyDown(project, { key: "Enter" });
    await waitFor(() => expect(api.list).toHaveBeenCalledWith("edge", "/remote/project"));
  });

  it("connects to the folder the tab had open when Connect is pressed with Enter", async () => {
    render(<SFTPPanel aliases={["edge"]} initialLocation={{ alias: "edge", path: "/remote/logs" }} />);
    const connect = await screen.findByRole("button", { name: "Connect" });
    connect.focus();

    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(api.list).toHaveBeenCalled());
    expect(api.list).toHaveBeenCalledWith("edge", "/remote/logs", connecting);
    expect(api.list).toHaveBeenCalledTimes(1);
  });

  it("retries the folder that failed when Try again is pressed with Enter", async () => {
    api.list.mockRejectedValueOnce(new ApiError("sftp_failed", 502, null));
    render(<SFTPPanel aliases={["edge"]} initialLocation={{ alias: "edge", path: "/remote/logs" }} />);
    await userEvent.click(await screen.findByRole("button", { name: "Connect" }));
    const retry = within(await screen.findByRole("alert")).getByRole("button", { name: "Try again" });
    api.list.mockClear();
    retry.focus();

    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(api.list).toHaveBeenCalled());
    expect(api.list.mock.calls[0]?.[1]).toBe("/remote/logs");
  });

  describe("前回のフォルダを開けなかったタブ", () => {
    async function connectToLostFolder(failure: ApiError) {
      api.list.mockImplementation(async (_alias: string, path: string) => {
        if (path === "/remote/gone") throw failure;
        return { path: "/remote", entries: [] };
      });
      render(<SFTPPanel aliases={["edge"]} initialLocation={{ alias: "edge", path: "/remote/gone" }} showTransfers={false} />);
      await userEvent.click(await screen.findByRole("button", { name: "Connect" }));
      return screen.findByRole("alert");
    }

    it.each([
      { code: "sftp_not_found", status: 404 },
      { code: "sftp_permission_denied", status: 403 },
      { code: "sftp_wrong_type", status: 422 },
      { code: "invalid_request", status: 400 },
    ])("フォルダが原因なら（$code）、［Home directory］でホームを開ける", async ({ code, status }) => {
      const failure = await connectToLostFolder(new ApiError(code, status, null));
      await userEvent.click(within(failure).getByRole("button", { name: "Home directory" }));

      await waitFor(() => expect(screen.getByTestId("sftp-current-path")).toHaveAttribute("data-path", "/remote"));
      expect(api.list).toHaveBeenLastCalledWith("edge", "", connecting);
    });

    it("接続できなかったなら、［Home directory］は出さない", async () => {
      const failure = await connectToLostFolder(new ApiError("sftp_failed", 502, null));

      expect(within(failure).getByRole("button", { name: "Try again" })).toBeVisible();
      expect(within(failure).queryByRole("button", { name: "Home directory" })).toBeNull();
    });
  });

  it("sorts by the column whose heading is pressed with Enter, without leaving the folder", async () => {
    api.list.mockResolvedValue({
      path: "/remote",
      entries: [
        { name: "alpha.txt", path: "/remote/alpha.txt", type: "file", size: 9, mode: "-rw-r--r--", modifiedAt: "", revision: "alpha" },
        { name: "beta.txt", path: "/remote/beta.txt", type: "file", size: 2, mode: "-rw-r--r--", modifiedAt: "", revision: "beta" },
      ],
    });
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    const size = await screen.findByRole("columnheader", { name: /^Size/ });
    api.list.mockClear();
    within(size).getByRole("button").focus();

    await userEvent.keyboard("{Enter}");
    expect(size).toHaveAttribute("aria-sort", "ascending");
    expect(api.list).not.toHaveBeenCalled();
  });

  it("renames with F2 and deletes with Delete, returning focus to the row when the dialog is cancelled", async () => {
    const addRemoteTransfers = vi.spyOn(sftpTransferManager, "addRemoteTransfers").mockResolvedValue([]);
    api.list.mockResolvedValue({
      path: "/remote",
      entries: [{ name: "notes.txt", path: "/remote/notes.txt", type: "file", size: 4, mode: "0644", modifiedAt: "", revision: "file" }],
    });
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    const notes = await screen.findByRole("button", { name: "notes.txt" });
    await userEvent.click(notes);

    fireEvent.keyDown(notes, { key: "F2" });
    const renameDialog = await screen.findByRole("dialog", { name: "Rename" });
    expect(within(renameDialog).getByRole("textbox", { name: "New name" })).toHaveValue("notes.txt");
    await userEvent.click(within(renameDialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "notes.txt" })).toHaveFocus());

    fireEvent.keyDown(screen.getByRole("button", { name: "notes.txt" }), { key: "Delete" });
    const deleteDialog = await screen.findByRole("dialog", { name: "Delete 1 item from edge?" });
    await userEvent.click(within(deleteDialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "notes.txt" })).toHaveFocus());
    expect(addRemoteTransfers).not.toHaveBeenCalled();
    addRemoteTransfers.mockRestore();
  });

  it("opens the same actions from a right click as from the overflow button", async () => {
    api.list.mockResolvedValue({
      path: "/remote",
      entries: [
        { name: "notes.txt", path: "/remote/notes.txt", type: "file", size: 4, mode: "0644", modifiedAt: "", revision: "file" },
        { name: "other.txt", path: "/remote/other.txt", type: "file", size: 5, mode: "0644", modifiedAt: "", revision: "other" },
      ],
    });
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");

    await userEvent.click(await screen.findByRole("button", { name: "notes.txt" }));
    await userEvent.click(screen.getByRole("button", { name: "Actions for notes.txt" }));
    const overflowItems = within(screen.getByRole("menu", { name: "Actions for notes.txt" }))
      .getAllByRole("menuitem").map((item) => item.textContent);
    await userEvent.keyboard("{Escape}");

    fireEvent.contextMenu(screen.getByRole("button", { name: "other.txt" }));
    const contextMenu = await screen.findByRole("menu", { name: "Actions for other.txt" });
    expect(within(contextMenu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual(overflowItems);
    expect(screen.getByRole("checkbox", { name: "Select other.txt" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Select notes.txt" })).not.toBeChecked();
  });

  it("previews an image and lists its properties in the details dialog", async () => {
    api.list.mockResolvedValue({
      path: "/remote",
      entries: [{ name: "photo.png", path: "/remote/photo.png", type: "file", size: 2048, mode: "-rw-r--r--", modifiedAt: "2026-08-24T10:00:00Z", revision: "rev-7" }],
    });
    api.previewFile.mockResolvedValue({ contentType: "image/png", revision: "rev-7", blob: new Blob(["png"], { type: "image/png" }) });

    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    await userEvent.dblClick(await screen.findByRole("button", { name: "photo.png" }));

    const dialog = await screen.findByRole("dialog", { name: "Details for photo.png" });
    const image = await within(dialog).findByRole("img", { name: "photo.png" });
    // A data: URL, because the app's CSP allows data: for images and nothing else.
    expect(image.getAttribute("src")).toMatch(/^data:image\/png;base64,/);
    expect(api.previewFile).toHaveBeenCalledWith("edge", "/remote/photo.png");
    expect(api.readText).not.toHaveBeenCalled();
    const properties = within(dialog).getByRole("group", { name: "Properties" });
    expect(properties).toHaveTextContent("/remote/photo.png");
    expect(properties).toHaveTextContent("2,048 (2.0 KiB)");
    expect(properties).toHaveTextContent("-rw-r--r-- (644)");
    expect(properties).toHaveTextContent("rev-7");
    // A picture is not edited as text.
    expect(within(dialog).queryByRole("button", { name: "Edit file" })).toBeNull();
    expect(within(dialog).getByRole("button", { name: "Download" })).toBeVisible();

    await userEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: "Details for photo.png" })).not.toBeInTheDocument();
  });

  it("steps the details through the files the pane shows, passing over folders", async () => {
    const file = (name: string) => ({ name, path: `/remote/${name}`, type: "file" as const, size: 10, mode: "-rw-r--r--", modifiedAt: "", revision: name });
    api.list.mockResolvedValue({
      path: "/remote",
      entries: [file("a.png"), { name: "photos", path: "/remote/photos", type: "directory", size: 0, mode: "drwxr-xr-x", modifiedAt: "", revision: "d" }, file("b.png"), file("c.png")],
    });
    api.previewFile.mockResolvedValue({ contentType: "image/png", revision: "r", blob: new Blob(["png"], { type: "image/png" }) });

    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    await userEvent.dblClick(await screen.findByRole("button", { name: "b.png" }));

    const dialog = await screen.findByRole("dialog", { name: "Details for b.png" });
    expect(within(dialog).getByText("2 / 3")).toBeVisible();
    await userEvent.click(within(dialog).getByRole("button", { name: "Next" }));
    expect(await screen.findByRole("dialog", { name: "Details for c.png" })).toBeVisible();
    expect(api.previewFile).toHaveBeenLastCalledWith("edge", "/remote/c.png");

    await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
    const first = await screen.findByRole("dialog", { name: "Details for a.png" });
    expect(within(first).getByRole("group", { name: "Properties" })).toHaveTextContent("/remote/a.png");
    expect(within(first).getByRole("button", { name: "Previous" })).toBeDisabled();
  });

  describe("ローカルの項目の詳細の［Download］", () => {
    const notes = { name: "notes.txt", path: "/home/me/notes.txt", type: "file", size: 5, mode: "-rw-r--r--", modifiedAt: "", revision: "notes" };
    const documents = { ...notes, name: "documents", path: "/home/me/documents", type: "directory", revision: "documents" };
    const shortcut = { ...notes, name: "shortcut", path: "/home/me/shortcut", type: "symlink", linkTarget: "notes.txt", targetType: "file", revision: "shortcut" };

    async function openLocalDetails(name: string, counterpart: { alias: string; path: string } | null = null) {
      api.listLocal.mockResolvedValue({ path: "/home/me", home: "/home/me", entries: [notes, documents, shortcut] });
      render(<SFTPPanel aliases={["edge"]} initialLocation={{ alias: localHostAlias, path: "/home/me" }} counterpart={counterpart} showTransfers={false} />);
      await userEvent.click(await screen.findByRole("button", { name }));
      await userEvent.click(screen.getByRole("button", { name: `Actions for ${name}` }));
      await userEvent.click(screen.getByRole("menuitem", { name: "Details" }));
      return screen.findByRole("dialog", { name: `Details for ${name}` });
    }

    it.each([
      { beside: "隣のペインが無いとき", counterpart: null },
      { beside: "隣のペインが接続先のとき", counterpart: { alias: "edge", path: "/srv" } },
    ])("$beside、ファイルを転送に回さず、ブラウザで保存する", async ({ counterpart }) => {
      const contents = new Blob(["hello"]);
      api.downloadLocalFile.mockResolvedValue(contents);
      const addRemoteTransfers = vi.spyOn(sftpTransferManager, "addRemoteTransfers").mockResolvedValue(["put-one"]);
      try {
        const details = await openLocalDetails("notes.txt", counterpart);
        await userEvent.click(within(details).getByRole("button", { name: "Download" }));

        await waitFor(() => expect(api.saveDownload).toHaveBeenCalledWith("/home/me/notes.txt", false, [contents]));
        expect(api.downloadLocalFile).toHaveBeenCalledWith("/home/me/notes.txt");
        expect(addRemoteTransfers).not.toHaveBeenCalled();
      } finally { addRemoteTransfers.mockRestore(); }
    });

    it("保存できなかった理由を、詳細の中に表示する", async () => {
      api.downloadLocalFile.mockRejectedValue(new ApiError("sftp_not_found", 404, null));
      const details = await openLocalDetails("notes.txt");
      await userEvent.click(within(details).getByRole("button", { name: "Download" }));

      expect(await within(details).findByRole("alert")).toHaveTextContent("The file or folder was not found.");
    });

    it.each(["documents", "shortcut"])("sshcエンジンがブラウザへ送らない項目（%s）には出さない", async (name) => {
      const details = await openLocalDetails(name);

      expect(within(details).getByRole("button", { name: "Rename" })).toBeVisible();
      expect(within(details).queryByRole("button", { name: "Download" })).toBeNull();
    });
  });

  it("summarises the count and the total size when several entries are inspected together", async () => {
    api.list.mockResolvedValue({
      path: "/remote",
      entries: [
        { name: "first.bin", path: "/remote/first.bin", type: "file", size: 1024, mode: "0644", modifiedAt: "", revision: "one" },
        { name: "second.bin", path: "/remote/second.bin", type: "file", size: 3072, mode: "0644", modifiedAt: "", revision: "two" },
      ],
    });
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    await userEvent.click(await screen.findByRole("checkbox", { name: "Select all entries" }));
    expect(screen.getByText("2 selected · 4.0 KiB")).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "Actions for 2 selected items" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Details" }));

    const dialog = await screen.findByRole("dialog", { name: "Details for 2 selected items" });
    const properties = within(dialog).getByRole("group", { name: "Properties" });
    expect(properties).toHaveTextContent("4,096 (4.0 KiB)");
    expect(within(dialog).getByRole("list", { name: "Selected items" })).toHaveTextContent("/remote/second.bin");
    expect(api.previewFile).not.toHaveBeenCalled();
  });

  it("calculates the bounded contents size for a directory in its details", async () => {
    api.list.mockResolvedValue({
      path: "/remote",
      entries: [{ name: "project", path: "/remote/project", type: "directory", size: 0, mode: "0755", modifiedAt: "2026-08-24T10:00:00Z", revision: "dir" }],
    });
    api.directoryStats.mockResolvedValue({
      path: "/remote/project", bytes: 4096, files: 3, directories: 2, truncated: false,
    });
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    await userEvent.click(await screen.findByRole("button", { name: "project" }));
    await userEvent.click(screen.getByRole("button", { name: "Actions for project" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Details" }));

    const dialog = await screen.findByRole("dialog", { name: "Details for project" });
    const properties = within(dialog).getByRole("group", { name: "Properties" });
    await waitFor(() => expect(properties).toHaveTextContent("4,096 (4.0 KiB)"));
    expect(properties).toHaveTextContent("Files inside3");
    expect(properties).toHaveTextContent("Folders inside1");
    expect(api.directoryStats).toHaveBeenCalledWith("edge", "/remote/project");
  });

  it("offers to undo a rename and puts the old name back", async () => {
    api.list.mockResolvedValue({
      path: "/remote",
      entries: [{ name: "notes.txt", path: "/remote/notes.txt", type: "file", size: 4, mode: "0644", modifiedAt: "", revision: "file" }],
    });
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    await userEvent.click(await screen.findByRole("button", { name: "notes.txt" }));
    await userEvent.click(screen.getByRole("button", { name: "Actions for notes.txt" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename" }));

    const dialog = screen.getByRole("dialog", { name: "Rename" });
    await userEvent.clear(within(dialog).getByRole("textbox", { name: "New name" }));
    await userEvent.type(within(dialog).getByRole("textbox", { name: "New name" }), "diary.txt");
    await userEvent.click(within(dialog).getByRole("button", { name: "Rename" }));
    await waitFor(() => expect(api.rename).toHaveBeenCalledWith("edge", "/remote/notes.txt", "/remote/diary.txt"));

    expect(await screen.findByText("Renamed to diary.txt.")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(api.rename).toHaveBeenLastCalledWith("edge", "/remote/diary.txt", "/remote/notes.txt"));
    expect(screen.queryByText("Renamed to diary.txt.")).not.toBeInTheDocument();
  });

  it("says an empty directory is empty rather than showing a bare table", async () => {
    api.list.mockResolvedValue({ path: "/", entries: [] });
    render(<SFTPPanel aliases={["edge"]} />);

    expect((await screen.findAllByText("Select a host")).length).toBeGreaterThan(0);
    await chooseHost("edge");

    expect(await screen.findByText("This directory is empty.")).toBeVisible();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("explains a failed listing where the rows would be and retries from there", async () => {
    api.list.mockRejectedValueOnce(new ApiError("sftp_failed", 502, null));
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");

    const failure = await screen.findByRole("alert");
    expect(failure).toHaveTextContent("Could not connect.");
    expect(screen.getAllByRole("alert")).toHaveLength(1);

    api.list.mockResolvedValue({ path: "/remote", entries: [] });
    await userEvent.click(within(failure).getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("This directory is empty.")).toBeVisible();
  });

  it("searches file contents with a mode switch and opens a result in the editor", async () => {
    api.list.mockResolvedValue({ path: "/srv", entries: [] });
    const entry = { name: "notes.txt", path: "/srv/sub/notes.txt", type: "file", size: 12, mode: "0644", modifiedAt: "", revision: "meta-revision" };
    api.search.mockResolvedValue({ path: "/srv", query: "needle", entries: [], truncated: true, bytesRead: 12, omissions: [{ reason: "binary", count: 1 }], matches: [{ entry, line: 2, snippet: "needle here" }] });
    api.readText.mockResolvedValue({ entry, contents: "first\nneedle here\n", revision: "content-revision" });
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    await userEvent.click(screen.getByRole("button", { name: "Search mode" }));
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Search mode" }), "content");
    const scope = screen.getByText("Search scope and limits");
    const explanation = screen.getByText(/Find exact text, with matching case/);
    expect(explanation).not.toBeVisible();
    await userEvent.click(scope);
    expect(explanation).toBeVisible();
    await userEvent.click(scope);
    await userEvent.click(within(screen.getByRole("dialog", { name: "Search mode" })).getByRole("button", { name: "Close" }));
    await userEvent.type(screen.getByRole("searchbox", { name: "Text to find in files" }), "needle{Enter}");
    const match = await screen.findByRole("button", { name: "Open /srv/sub/notes.txt at line 2" });
    expect(screen.getByText("Matching lines: 1 for “needle” under /srv. Some entries were skipped or not searched.")).toBeVisible();
    expect(api.search).toHaveBeenLastCalledWith({ alias: "edge", path: "/srv", query: "needle", mode: "content", signal: expect.any(AbortSignal) });
    await userEvent.click(match);
    await waitFor(() => expect(api.readText).toHaveBeenCalledWith("edge", "/srv/sub/notes.txt", { expectedRevision: "meta-revision" }));
  });

  it("stops an active content search without replacing the current file list", async () => {
    api.list.mockResolvedValue({ path: "/srv", entries: [] });
    let finish!: (result: unknown) => void;
    api.search.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    await userEvent.click(screen.getByRole("button", { name: "Search mode" }));
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Search mode" }), "content");
    await userEvent.click(within(screen.getByRole("dialog", { name: "Search mode" })).getByRole("button", { name: "Close" }));
    await userEvent.type(screen.getByRole("searchbox", { name: "Text to find in files" }), "needle{Enter}");
    const request = api.search.mock.calls.at(-1)?.[0] as { signal: AbortSignal };
    await userEvent.click(await screen.findByRole("button", { name: "Stop search" }));
    expect(request.signal.aborted).toBe(true);
    finish({ path: "/srv", query: "needle", entries: [], truncated: false, matches: [] });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Stop search" })).not.toBeInTheDocument());
    expect(screen.queryByText("No matching text was found.")).not.toBeInTheDocument();
  });

  it("retains local name filtering after leaving a remote content search mode", async () => {
    const entry = { name: "notes.txt", path: "/local/notes.txt", type: "file", size: 12, mode: "0644", modifiedAt: "", revision: "revision" };
    api.listLocal.mockResolvedValue({ path: "/local", home: "/local", entries: [entry, { ...entry, name: "other.txt", path: "/local/other.txt" }] });
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    await userEvent.click(screen.getByRole("button", { name: "Search mode" }));
    await userEvent.selectOptions(screen.getByRole("combobox", { name: "Search mode" }), "content");
    await userEvent.click(within(screen.getByRole("dialog", { name: "Search mode" })).getByRole("button", { name: "Close" }));
    await userEvent.click(screen.getByRole("button", { name: "Host" }));
    const local = await screen.findByText("Local", { selector: "span.font-medium" });
    await userEvent.click(local.closest("button")!);
    await screen.findByRole("button", { name: "other.txt" });
    await userEvent.type(screen.getByRole("searchbox", { name: "Filter entries" }), "notes");
    expect(screen.getByRole("button", { name: "notes.txt" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "other.txt" })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Search mode" })).not.toBeInTheDocument();
  });

  describe.each([false, true])("IME input with mobile layout %s", (mobile) => {
    beforeEach(() => {
      vi.stubGlobal("matchMedia", vi.fn((query: string) => ({
        matches: mobile && query === mobileViewportQuery, media: query,
        addEventListener: vi.fn(), removeEventListener: vi.fn(),
      })));
    });
    afterEach(() => vi.unstubAllGlobals());

    it.each([
      { isComposing: true },
      { isComposing: false, keyCode: 229 },
    ])("starts searching only after composition ends (%j)", async (composition) => {
      api.search.mockResolvedValue({ path: "/remote", query: "資料", entries: [], truncated: false });
      render(<SFTPPanel aliases={["edge"]} />);
      await chooseHost("edge");
      await screen.findByText("This directory is empty.");
      if (mobile) await userEvent.click(screen.getByRole("button", { name: "Search files" }));
      const input = screen.getByRole("searchbox", { name: "Filter entries" });
      await userEvent.click(input);
      fireEvent.change(input, { target: { value: "資料" } });
      expect(fireEvent.keyDown(input, { key: "Enter", ...composition })).toBe(true);
      expect(api.search).not.toHaveBeenCalled();
      expect(input).toHaveFocus();

      await userEvent.keyboard("{Enter}");
      await waitFor(() => expect(api.search).toHaveBeenCalledExactlyOnceWith({
        alias: "edge", path: "/remote", query: "資料", mode: "name", signal: expect.any(AbortSignal),
      }));
    });

    it.each([
      { isComposing: true },
      { isComposing: false, keyCode: 229 },
    ])("keeps path editing open on composition Escape (%j)", async (composition) => {
      render(<SFTPPanel aliases={["edge"]} />);
      await chooseHost("edge");
      await screen.findByText("This directory is empty.");
      await userEvent.click(screen.getByRole("button", { name: "Edit path" }));
      const input = screen.getByRole("textbox", { name: "Remote path" });
      fireEvent.change(input, { target: { value: "/資料" } });
      fireEvent.keyDown(input, { key: "Escape", ...composition });
      expect(input).toHaveFocus();
      expect(input).toHaveValue("/資料");

      await userEvent.keyboard("{Escape}");
      expect(input).not.toBeInTheDocument();
      expect(api.list).toHaveBeenCalledTimes(1);
    });
  });

  it("searches below the open directory and shows where each match lives", async () => {
    api.list.mockResolvedValue({
      path: "/srv",
      entries: [{ name: "app", path: "/srv/app", type: "directory", size: 0, mode: "0755", modifiedAt: "", revision: "dir" }],
    });
    api.search.mockResolvedValue({
      path: "/srv",
      query: "log",
      truncated: false,
      entries: [
        { name: "report.log", path: "/srv/app/report.log", type: "file", size: 3, mode: "0644", modifiedAt: "", revision: "one" },
        { name: "other.log", path: "/srv/app/logs/other.log", type: "file", size: 5, mode: "0644", modifiedAt: "", revision: "two" },
      ],
    });
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    await screen.findByRole("button", { name: "app" });

    await userEvent.type(screen.getByRole("searchbox", { name: "Filter entries" }), "log{Enter}");
    await waitFor(() => expect(api.search).toHaveBeenCalledWith({ alias: "edge", path: "/srv", query: "log", mode: "name", signal: expect.any(AbortSignal) }));

    expect(await screen.findByText("2 matches for “log” under /srv")).toBeVisible();
    const table = screen.getByRole("table");
    expect(within(table).getByRole("button", { name: "report.log" })).toBeVisible();
    // Each row says which directory it came from, since they differ.
    expect(within(table).getByText("/srv/app/logs")).toBeVisible();
    expect(screen.queryByRole("button", { name: "app" })).not.toBeInTheDocument();

    await userEvent.click(within(table).getByRole("button", { name: "other.log" }));
    await userEvent.click(screen.getByRole("button", { name: "Actions for other.log" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Go to containing folder" }));
    await waitFor(() => expect(api.list).toHaveBeenCalledWith("edge", "/srv/app/logs"));
    expect(screen.queryByText(/matches for/)).not.toBeInTheDocument();
  });

  describe("フォルダを開いたときの絞り込みの欄", () => {
    const logs = { name: "logs", path: "/remote/logs", type: "directory", size: 0, mode: "0755", modifiedAt: "", revision: "logs" };
    const inner = { ...logs, name: "inner.txt", path: "/remote/logs/inner.txt", type: "file", revision: "inner" };

    beforeEach(async () => {
      api.list.mockImplementation(async (_alias: string, path: string) => path === "/remote/logs"
        ? { path, entries: [inner] }
        : { path: "/remote", entries: [logs] });
      api.search.mockResolvedValue({ path: "/remote", query: "logs", truncated: false, entries: [logs] });
      render(<SFTPPanel aliases={["edge"]} showTransfers={false} />);
      await chooseHost("edge");
      await screen.findByRole("button", { name: "logs" });
    });

    it("検索結果のフォルダを開くと空になり、中の項目がすべて見える", async () => {
      await userEvent.type(screen.getByRole("searchbox", { name: "Filter entries" }), "logs{Enter}");
      await screen.findByText(/matches for/);
      await userEvent.dblClick(screen.getByRole("button", { name: "logs" }));

      expect(await screen.findByRole("button", { name: "inner.txt" })).toBeVisible();
      expect(screen.getByRole("searchbox", { name: "Filter entries" })).toHaveValue("");
    });

    it("検索せずに絞り込んだフォルダを開くと、入力した語を残す", async () => {
      await userEvent.type(screen.getByRole("searchbox", { name: "Filter entries" }), "logs");
      await userEvent.dblClick(screen.getByRole("button", { name: "logs" }));
      await waitFor(() => expect(screen.getByTestId("sftp-current-path")).toHaveAttribute("data-path", "/remote/logs"));

      expect(screen.getByRole("searchbox", { name: "Filter entries" })).toHaveValue("logs");
    });
  });

  it("renames a search result inside its own directory and stays in the results", async () => {
    api.list.mockResolvedValue({ path: "/srv", entries: [] });
    api.search.mockResolvedValue({
      path: "/srv",
      query: "log",
      truncated: false,
      entries: [{ name: "report.log", path: "/srv/app/report.log", type: "file", size: 3, mode: "0644", modifiedAt: "", revision: "one" }],
    });
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    await userEvent.type(screen.getByRole("searchbox", { name: "Filter entries" }), "log{Enter}");
    await userEvent.click(await screen.findByRole("button", { name: "report.log" }));

    await userEvent.click(screen.getByRole("button", { name: "Actions for report.log" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    const dialog = screen.getByRole("dialog", { name: "Rename" });
    await userEvent.clear(within(dialog).getByRole("textbox", { name: "New name" }));
    await userEvent.type(within(dialog).getByRole("textbox", { name: "New name" }), "old.log");
    await userEvent.click(within(dialog).getByRole("button", { name: "Rename" }));

    // The entry's own directory, not the one the panel happens to show.
    await waitFor(() => expect(api.rename).toHaveBeenCalledWith("edge", "/srv/app/report.log", "/srv/app/old.log"));
    await waitFor(() => expect(api.search).toHaveBeenCalledTimes(2));
    expect(screen.getByText(/matches for/)).toBeVisible();
  });

  it("keeps the new folder dialog waiting while the folder is made, and says inside it why the folder was not made", async () => {
    let refuse: (error: unknown) => void = () => undefined;
    api.mkdir.mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = reject; }));
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    await userEvent.click(screen.getByRole("button", { name: "Create or upload" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "New folder" }));
    const dialog = screen.getByRole("dialog", { name: "New folder" });
    await userEvent.type(within(dialog).getByRole("textbox", { name: "Folder name" }), "logs");
    await userEvent.click(within(dialog).getByRole("button", { name: "New folder" }));

    expect(within(dialog).getByRole("button", { name: "Creating…" })).toHaveAttribute("aria-busy", "true");
    refuse(new ApiError("sftp_exists", 409, null));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("An entry with the same name already exists.");
    expect(within(dialog).getByRole("textbox", { name: "Folder name" })).toHaveValue("logs");
    // 背面のペインの帯には出さない。ダイアログに隠れて見えないため。
    expect(screen.getAllByText("An entry with the same name already exists.")).toHaveLength(1);

    await userEvent.click(within(dialog).getByRole("button", { name: "New folder" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "New folder" })).not.toBeInTheDocument());
    expect(api.mkdir).toHaveBeenLastCalledWith("edge", "/remote/logs");
  });

  it("does not rename on the host the pane moved to while the name dialog was open", async () => {
    api.list.mockImplementation(async (alias: string) => ({
      path: "/remote",
      entries: alias === "edge"
        ? [{ name: "notes.txt", path: "/remote/notes.txt", type: "file", size: 12, mode: "0644", modifiedAt: "", revision: "file" }]
        : [],
    }));
    const { rerender } = render(<SFTPPanel aliases={["edge", "mirage"]} />);
    await chooseHost("edge");
    await userEvent.click(await screen.findByRole("button", { name: "notes.txt" }));
    await userEvent.click(screen.getByRole("button", { name: "Actions for notes.txt" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    expect(screen.getByRole("dialog", { name: "Rename" })).toBeVisible();

    // ターミナルのパスの操作は、ダイアログを開いたままのペインを別の接続先へ移せる。
    rerender(<SFTPPanel aliases={["edge", "mirage"]} target={{ alias: "mirage", path: "/remote/other", action: "browse", request: 1 }} />);
    await waitFor(() => expect(screen.getByRole("button", { name: "Host" })).toHaveAttribute("data-value", "mirage"));
    const dialog = screen.queryByRole("dialog", { name: "Rename" });
    if (dialog !== null) {
      const name = within(dialog).getByRole("textbox", { name: "New name" });
      await userEvent.clear(name);
      await userEvent.type(name, "notes.md");
      await userEvent.click(within(dialog).getByRole("button", { name: "Rename" }));
    }

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Rename" })).not.toBeInTheDocument());
    expect(api.rename).not.toHaveBeenCalled();
  });

  it("keeps the rename dialog waiting until the entry is renamed", async () => {
    api.list.mockResolvedValue({
      path: "/remote",
      entries: [{ name: "notes.txt", path: "/remote/notes.txt", type: "file", size: 12, mode: "0644", modifiedAt: "", revision: "file" }],
    });
    let finish: () => void = () => undefined;
    api.rename.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve(undefined); }));
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    await userEvent.click(await screen.findByRole("button", { name: "notes.txt" }));
    await userEvent.click(screen.getByRole("button", { name: "Actions for notes.txt" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Rename" }));
    const dialog = screen.getByRole("dialog", { name: "Rename" });
    const name = within(dialog).getByRole("textbox", { name: "New name" });
    await userEvent.clear(name);
    await userEvent.type(name, "notes.md");
    await userEvent.click(within(dialog).getByRole("button", { name: "Rename" }));

    expect(within(dialog).getByRole("button", { name: "Renaming…" })).toHaveAttribute("aria-busy", "true");
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeDisabled();
    finish();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Rename" })).not.toBeInTheDocument());
    expect(api.rename).toHaveBeenCalledWith("edge", "/remote/notes.txt", "/remote/notes.md");
    expect(await screen.findByText("Renamed to notes.md.")).toBeVisible();
  });

  it("says which file it is opening while the editor waits for it", async () => {
    api.list.mockResolvedValue({
      path: "/remote",
      entries: [{ name: "notes.txt", path: "/remote/notes.txt", type: "file", size: 12, mode: "0644", modifiedAt: "", revision: "rev" }],
    });
    let deliver: () => void = () => undefined;
    api.readText.mockImplementationOnce(() => new Promise((resolve) => {
      deliver = () => resolve({
        entry: { name: "notes.txt", path: "/remote/notes.txt", type: "file", size: 12, mode: "0644", modifiedAt: "", revision: "rev" },
        contents: "hello\n",
        revision: "rev",
      });
    }));
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    await userEvent.click(await screen.findByRole("button", { name: "notes.txt" }));
    await userEvent.click(screen.getByRole("button", { name: "Actions for notes.txt" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Edit file" }));

    const opening = (await screen.findByText("Opening the file…")).closest("[role=status]");
    expect(opening).toHaveTextContent("/remote/notes.txt");
    deliver();
    expect(await screen.findByRole("dialog", { name: "edge:/remote/notes.txt" })).toBeVisible();
    expect(screen.queryByText("Opening the file…")).not.toBeInTheDocument();
  });

  describe("確認やダイアログを開いているあいだに、別の削除が完了して一覧を読み直したとき", () => {
    const notes = { name: "notes.txt", path: "/remote/notes.txt", type: "file" as const, size: 5, mode: "-rw-r--r--", modifiedAt: "", revision: "rev" };
    const old = { ...notes, name: "old.txt", path: "/remote/old.txt", revision: "old" };

    async function completeDeletionOfOld() {
      api.list.mockResolvedValue({ path: "/remote", entries: [notes] });
      await completeTransfers();
      await waitFor(() => expect(screen.queryByRole("button", { name: "old.txt" })).toBeNull());
    }

    beforeEach(async () => {
      api.list.mockResolvedValue({ path: "/remote", entries: [notes, old] });
      render(<SFTPPanel aliases={["edge"]} showTransfers={false} />);
      await chooseHost("edge");
      await queueDeletion("old.txt");
    });

    it("削除の確認の［Delete］で、確認に出ている項目を削除できる", async () => {
      await chooseAction("notes.txt", "Delete");
      const confirmation = screen.getByRole("dialog", { name: "Delete 1 item from edge?" });
      await completeDeletionOfOld();
      await userEvent.click(within(confirmation).getByRole("button", { name: "Delete" }));

      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(api.createTransfer).toHaveBeenLastCalledWith(expect.objectContaining({ alias: "edge", operation: "delete", remotePath: "/remote/notes.txt" }));
    });

    it("権限を変更すると、［Undo］が出る", async () => {
      await chooseAction("notes.txt", "Change permissions");
      const form = screen.getByRole("dialog", { name: "Change permissions" });
      await completeDeletionOfOld();
      fireEvent.change(within(form).getByRole("textbox", { name: "Permissions (octal, for example 640)" }), { target: { value: "600" } });
      await userEvent.click(within(form).getByRole("button", { name: "Review changes" }));
      await userEvent.click(within(await screen.findByRole("dialog", { name: "Confirm permission changes" })).getByRole("button", { name: "Apply" }));

      expect(await screen.findByText("Permissions set to 600.")).toBeVisible();
      expect(screen.getByRole("button", { name: "Undo" })).toBeVisible();
    });

    it("シンボリックリンクを作ると、作ったリンクが一覧に出る", async () => {
      const link = { ...notes, name: "latest", path: "/remote/latest", type: "symlink" as const, linkTarget: "notes.txt", targetType: "file" as const, revision: "link" };
      const createSymlink = vi.spyOn(remoteMetadataApi, "createSymlink").mockResolvedValue(link);
      await userEvent.click(screen.getByRole("button", { name: "Folder actions" }));
      await userEvent.click(screen.getByRole("menuitem", { name: "Create symbolic link" }));
      const form = screen.getByRole("dialog", { name: "Create symbolic link" });
      await completeDeletionOfOld();
      api.list.mockResolvedValue({ path: "/remote", entries: [notes, link] });
      fireEvent.change(within(form).getByRole("textbox", { name: "Name" }), { target: { value: "latest" } });
      fireEvent.change(within(form).getByRole("textbox", { name: "Points to" }), { target: { value: "notes.txt" } });
      await userEvent.click(within(form).getByRole("button", { name: "Create" }));

      expect(await screen.findByRole("button", { name: /^latest/ })).toBeInTheDocument();
      createSymlink.mockRestore();
    });
  });

  describe("sshcエンジンの転送が完了したとき", () => {
    const project = { name: "project", path: "/remote/project", type: "directory", size: 0, mode: "0755", modifiedAt: "", revision: "project" };
    const notes = { ...project, name: "notes.txt", path: "/remote/notes.txt", type: "file", revision: "notes" };

    type TransferEnds = { operation: "copy" | "move"; source: string; target: string };

    // source と target は「接続先:パス」。
    async function completeTransfer({ operation, source, target }: TransferEnds) {
      const [sourceAlias = "", sourcePath = ""] = source.split(":");
      const [targetAlias = "", targetPath = ""] = target.split(":");
      await act(async () => {
        await sftpTransferManager.addRemoteTransfers([{ sourceAlias, sourcePath, targetAlias, targetPath, kind: "file", name: "notes.txt", totalBytes: 1 }], operation);
      });
      api.list.mockClear();
      await completeTransfers();
    }

    beforeEach(async () => {
      api.list.mockResolvedValue({ path: "/remote", entries: [project, notes] });
      render(<SFTPPanel aliases={["edge", "mirage"]} showTransfers={false} />);
      await chooseHost("edge");
      await screen.findByRole("button", { name: "notes.txt" });
    });

    it.each([
      { change: "同じフォルダへの複製", operation: "copy", source: "edge:/remote/notes.txt", target: "edge:/remote/notes.copy" },
      { change: "ほかの接続先からのコピー", operation: "copy", source: "mirage:/srv/app.log", target: "edge:/remote/app.log" },
      { change: "まだ無いフォルダの中へのコピー", operation: "copy", source: "mirage:/srv/logs/app.log", target: "edge:/remote/logs/app.log" },
      { change: "ほかのフォルダからの移動", operation: "move", source: "edge:/archive/app.log", target: "edge:/remote/app.log" },
      { change: "ほかのフォルダへの移動", operation: "move", source: "edge:/remote/notes.txt", target: "edge:/archive/notes.txt" },
      { change: "ほかの接続先への移動", operation: "move", source: "edge:/remote/notes.txt", target: "mirage:/srv/notes.txt" },
    ] as const)("$changeなら、一覧を1回読み直す", async (transfer) => {
      await completeTransfer(transfer);

      await waitFor(() => expect(api.list).toHaveBeenCalledExactlyOnceWith("edge", "/remote"));
    });

    it.each([
      { change: "ほかの接続先へのコピー", operation: "copy", source: "edge:/remote/notes.txt", target: "mirage:/remote/notes.txt" },
      { change: "一覧に出ているフォルダの中へのコピー", operation: "copy", source: "edge:/remote/notes.txt", target: "edge:/remote/project/notes.txt" },
    ] as const)("$changeなら、一覧を読み直さない", async (transfer) => {
      await completeTransfer(transfer);

      expect(api.list).not.toHaveBeenCalled();
    });

    it("検索結果の項目を移動したなら、検索をやり直す", async () => {
      api.search.mockResolvedValue({ path: "/remote", query: "notes", truncated: false, entries: [notes] });
      await userEvent.type(screen.getByRole("searchbox", { name: "Filter entries" }), "notes{Enter}");
      await screen.findByText(/matches for/);
      await completeTransfer({ operation: "move", source: "edge:/remote/notes.txt", target: "edge:/archive/notes.txt" });

      await waitFor(() => expect(api.search).toHaveBeenCalledTimes(2));
    });
  });

  it("空のフォルダをドロップすると、作ったフォルダが一覧に出る", async () => {
    render(<SFTPPanel aliases={["edge"]} showTransfers={false} />);
    await chooseHost("edge");
    await screen.findByText("This directory is empty.");
    api.list.mockResolvedValue({
      path: "/remote",
      entries: [{ name: "empty", path: "/remote/empty", type: "directory", size: 0, mode: "0755", modifiedAt: "", revision: "empty" }],
    });
    fireEvent.drop(screen.getByLabelText("Upload files or folders to the current remote directory"), {
      dataTransfer: { items: [{ webkitGetAsEntry: () => folderEntry("empty", []) }], files: [] },
    });

    expect(await screen.findByRole("button", { name: "empty" })).toBeInTheDocument();
    expect(api.mkdir).toHaveBeenCalledWith("edge", "/remote/empty");
  });

  describe("ほかの操作の途中で、表示中のフォルダへの転送が完了したとき", () => {
    const project = { name: "project", path: "/remote/project", type: "directory", size: 0, mode: "0755", modifiedAt: "", revision: "project" };
    const sent = { ...project, name: "sent.txt", path: "/remote/sent.txt", type: "file", revision: "sent" };
    const found = { ...sent, name: "app.log", path: "/remote/project/app.log", revision: "log" };
    const searchResult = { path: "/remote", query: "log", truncated: false, entries: [found] };
    const currentPath = () => screen.getByTestId("sftp-current-path");

    // このマシンから /remote へ sent.txt を送る転送（put）か、/remote/sent.txt を消す転送（delete）を積む。
    async function queueTransfer(operation: "put" | "delete") {
      await act(async () => {
        await sftpTransferManager.addRemoteTransfers([{
          sourceAlias: "edge", sourcePath: operation === "delete" ? sent.path : "/home/me/sent.txt",
          targetAlias: "edge", targetPath: sent.path, kind: "file", name: sent.name, totalBytes: 1,
        }], operation);
      });
    }

    beforeEach(async () => {
      api.list.mockImplementation(async (_alias: string, path: string) => path === "/remote/project"
        ? { path, entries: [] }
        : { path: "/remote", entries: [project, sent] });
      render(<SFTPPanel aliases={["edge"]} showTransfers={false} />);
      await chooseHost("edge");
      await screen.findByRole("button", { name: "project" });
    });

    it.each(["put", "delete"] as const)("別のフォルダの一覧を待っているあいだなら、その移動を取り消さない（%s）", async (operation) => {
      await queueTransfer(operation);
      let deliverListing: () => void = () => undefined;
      api.list.mockClear();
      api.list.mockImplementationOnce(() => new Promise((resolve) => { deliverListing = () => resolve({ path: "/remote/project", entries: [] }); }));
      await userEvent.dblClick(screen.getByRole("button", { name: "project" }));
      await completeTransfers();
      await act(async () => deliverListing());

      expect(currentPath()).toHaveAttribute("data-path", "/remote/project");
      expect(api.list).toHaveBeenCalledExactlyOnceWith("edge", "/remote/project");
    });

    it("移動に失敗すると、その理由を残したまま、元のフォルダの一覧を読み直す", async () => {
      await queueTransfer("put");
      let refuseListing: () => void = () => undefined;
      api.list.mockImplementationOnce(() => new Promise((_resolve, reject) => { refuseListing = () => reject(new ApiError("sftp_permission_denied", 403, null)); }));
      await userEvent.dblClick(screen.getByRole("button", { name: "project" }));
      await completeTransfers();
      api.list.mockClear();
      await act(async () => refuseListing());

      await waitFor(() => expect(api.list).toHaveBeenCalledExactlyOnceWith("edge", "/remote"));
      // 開こうとしたフォルダの行は選んだままなので、一覧の上には選んだ項目への操作が並ぶ。
      await waitFor(() => expect(screen.getByRole("button", { name: "Rename" })).toBeEnabled());
      expect(screen.getByText("Permission denied. Check the permissions on the host.")).toBeVisible();
    });

    it("完了したあとの読み直しに失敗しても、次に読み直せると、失敗した理由を消す", async () => {
      await queueTransfer("put");
      api.list.mockRejectedValueOnce(new ApiError("sftp_failed", 502, null));
      await completeTransfers();
      expect(await screen.findByText("Could not connect.")).toBeVisible();
      await queueTransfer("put");
      await completeTransfers();

      await waitFor(() => expect(screen.queryByText("Could not connect.")).toBeNull());
    });

    it("配下を検索しているあいだなら、検索の結果を表示する", async () => {
      await queueTransfer("put");
      let deliverResults: () => void = () => undefined;
      api.search.mockImplementationOnce(() => new Promise((resolve) => { deliverResults = () => resolve(searchResult); }));
      await userEvent.type(screen.getByRole("searchbox", { name: "Filter entries" }), "log{Enter}");
      await completeTransfers();
      await act(async () => deliverResults());

      expect(await screen.findByRole("button", { name: "app.log" })).toBeInTheDocument();
    });

    it("検索の結果を表示していると、結果と選んだ行を残す", async () => {
      await queueTransfer("put");
      api.search.mockResolvedValue(searchResult);
      await userEvent.type(screen.getByRole("searchbox", { name: "Filter entries" }), "log{Enter}");
      await userEvent.click(await screen.findByRole("button", { name: "app.log" }));
      api.list.mockClear();
      await completeTransfers();

      expect(api.list).not.toHaveBeenCalled();
      expect(api.search).toHaveBeenCalledOnce();
      expect(screen.getByRole("row", { name: /app\.log/ })).toHaveAttribute("aria-selected", "true");
    });

    it("完了したあとの読み直しを待つあいだにファイルをドロップすると、アップロードする", async () => {
      await queueTransfer("put");
      api.list.mockClear();
      api.list.mockImplementationOnce(() => new Promise(() => undefined));
      await completeTransfers();
      await waitFor(() => expect(api.list).toHaveBeenCalledOnce());
      fireEvent.drop(screen.getByLabelText("Upload files or folders to the current remote directory"), {
        dataTransfer: { files: [new File(["alpha"], "photo.txt")] },
      });

      await waitFor(() => expect(api.createTransfer).toHaveBeenLastCalledWith(expect.objectContaining({ direction: "upload", remotePath: "/remote/photo.txt" })));
    });
  });

  describe("エディタを開いているあいだの、一覧の読み直し", () => {
    const notes = { name: "notes.txt", path: "/remote/notes.txt", type: "file" as const, size: 5, mode: "0644", modifiedAt: "", revision: "rev" };
    const old = { ...notes, name: "old.txt", path: "/remote/old.txt", revision: "old" };
    const openedText = { entry: notes, contents: "hello", revision: "rev" };

    const findEditedText = () => screen.findByRole("textbox", { name: "Remote file contents" });

    beforeEach(() => {
      api.list.mockResolvedValue({ path: "/remote", entries: [notes, old] });
      api.readText.mockResolvedValue(openedText);
    });

    it("バックグラウンドの削除が完了すると、一覧だけが変わり、読み直しを待つあいだに入力した文字とフォーカスはエディタに残る", async () => {
      render(<SFTPPanel aliases={["edge"]} showTransfers={false} />);
      await chooseHost("edge");
      await queueDeletion("old.txt");
      await chooseAction("notes.txt", "Edit file");
      const editedText = await findEditedText();

      let deliverListing: () => void = () => undefined;
      api.list.mockImplementationOnce(() => new Promise((resolve) => {
        deliverListing = () => resolve({ path: "/remote", entries: [notes] });
      }));
      await completeTransfers();
      await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2));
      await userEvent.type(editedText, " there");
      deliverListing();

      await waitFor(() => expect(screen.queryByRole("button", { name: "old.txt" })).toBeNull());
      expect(screen.getByRole("textbox", { name: "Remote file contents" })).toHaveValue("hello there");
      expect(editedText).toHaveFocus();
    });

    it("編集中にバックグラウンドの削除が完了すると、保存したあとに一覧を読み直し、エディタは開いたままになる", async () => {
      render(<SFTPPanel aliases={["edge"]} showTransfers={false} />);
      await chooseHost("edge");
      await queueDeletion("old.txt");
      await chooseAction("notes.txt", "Edit file");
      await userEvent.type(await findEditedText(), " there");
      await completeTransfers();

      api.saveText.mockResolvedValue({ entry: { ...notes, revision: "saved" }, contents: "hello there", revision: "saved" });
      api.list
        // 保存したファイルのフォルダの読み直し。
        .mockResolvedValueOnce({ path: "/remote", entries: [notes, old] })
        // 保存で未編集に戻ったあとの、削除の結果の読み直し。
        .mockResolvedValueOnce({ path: "/remote", entries: [notes] });
      await userEvent.click(screen.getByRole("button", { name: "Save" }));

      await waitFor(() => expect(screen.queryByRole("button", { name: "old.txt" })).toBeNull());
      expect(await findEditedText()).toHaveValue("hello there");
    });

    it("検索結果から開いたファイルを保存すると、検索結果を見せたまま検索をやり直し、そのあいだも編集と保存ができる", async () => {
      const found = { ...notes, name: "app.log", path: "/remote/logs/app.log" };
      const searchResult = { path: "/remote", query: "log", truncated: false, entries: [found] };
      api.search.mockResolvedValueOnce(searchResult);
      api.readText.mockResolvedValue({ ...openedText, entry: found });
      render(<SFTPPanel aliases={["edge"]} showTransfers={false} />);
      await chooseHost("edge");
      await userEvent.type(screen.getByRole("searchbox", { name: "Filter entries" }), "log{Enter}");
      await chooseAction("app.log", "Edit file");
      await userEvent.type(await findEditedText(), " there");

      let deliverResults: () => void = () => undefined;
      api.search.mockImplementationOnce(() => new Promise((resolve) => { deliverResults = () => resolve(searchResult); }));
      api.saveText.mockResolvedValue({ entry: { ...found, revision: "saved" }, contents: "hello there", revision: "saved" });
      api.list.mockClear();
      await userEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(api.search).toHaveBeenCalledTimes(2));
      await userEvent.type(await findEditedText(), " again");
      expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
      await act(async () => deliverResults());

      expect(api.list).not.toHaveBeenCalled();
      expect(screen.getByTestId("sftp-current-path")).toHaveAttribute("data-path", "/remote");
      expect(screen.getByText(/matches for/)).toBeInTheDocument();
      expect(screen.getByRole("row", { name: /app\.log/ })).toHaveAttribute("aria-selected", "true");
      expect(screen.getByRole("textbox", { name: "Remote file contents" })).toHaveValue("hello there again");
    });

    it("ファイルを読み込んでいるあいだにバックグラウンドの削除が完了しても、エディタが開く", async () => {
      render(<SFTPPanel aliases={["edge"]} showTransfers={false} />);
      await chooseHost("edge");
      await queueDeletion("old.txt");
      let deliverText: () => void = () => undefined;
      api.readText.mockImplementationOnce(() => new Promise((resolve) => { deliverText = () => resolve(openedText); }));
      await chooseAction("notes.txt", "Edit file");

      api.list.mockResolvedValue({ path: "/remote", entries: [notes] });
      await completeTransfers();
      await waitFor(() => expect(screen.queryByRole("button", { name: "old.txt" })).toBeNull());
      deliverText();

      expect(await findEditedText()).toHaveValue("hello");
    });

    it("名前の変更を取り消しているあいだに開いたエディタは、取り消しが終わっても編集中の内容を残す", async () => {
      const renamed = { ...old, name: "diary.txt", path: "/remote/diary.txt" };
      render(<SFTPPanel aliases={["edge"]} showTransfers={false} />);
      await chooseHost("edge");
      await chooseAction("old.txt", "Rename");
      const dialog = screen.getByRole("dialog", { name: "Rename" });
      fireEvent.change(within(dialog).getByRole("textbox", { name: "New name" }), { target: { value: "diary.txt" } });
      api.list.mockResolvedValue({ path: "/remote", entries: [notes, renamed] });
      await userEvent.click(within(dialog).getByRole("button", { name: "Rename" }));

      let finishUndo: () => void = () => undefined;
      api.rename.mockImplementationOnce(() => new Promise<void>((resolve) => { finishUndo = resolve; }));
      await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
      await chooseAction("notes.txt", "Edit file");
      const editedText = await findEditedText();
      await userEvent.type(editedText, " there");
      api.list.mockResolvedValue({ path: "/remote", entries: [notes, old] });
      finishUndo();

      expect(await screen.findByRole("button", { name: "old.txt" })).toBeInTheDocument();
      expect(screen.getByRole("textbox", { name: "Remote file contents" })).toHaveValue("hello there");
      expect(editedText).toHaveFocus();
    });
  });

  it("opens the transfer manager once for each download or upload request, however many jobs it makes", async () => {
    api.list.mockResolvedValue({
      path: "/remote",
      entries: [
        { name: "first.txt", path: "/remote/first.txt", type: "file", size: 1, mode: "0644", modifiedAt: "", revision: "first" },
        { name: "second.txt", path: "/remote/second.txt", type: "file", size: 2, mode: "0644", modifiedAt: "", revision: "second" },
      ],
    });
    const onQueueOpen = vi.fn();
    render(<SFTPPanel aliases={["edge"]} onQueueOpen={onQueueOpen} />);
    await chooseHost("edge");
    await userEvent.click(await screen.findByRole("checkbox", { name: "Select all entries" }));
    await userEvent.click(screen.getByRole("button", { name: "Actions for 2 selected items" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Download" }));
    await waitFor(() => expect(api.createTransfer).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(onQueueOpen).toHaveBeenCalledOnce());

    fireEvent.drop(screen.getByLabelText("Upload files or folders to the current remote directory"), {
      dataTransfer: { files: [new File(["alpha"], "third.txt"), new File(["beta"], "fourth.txt")] },
    });
    await waitFor(() => expect(api.createTransfer).toHaveBeenCalledTimes(4));
    await waitFor(() => expect(onQueueOpen).toHaveBeenCalledTimes(2));
  });

  it("starts none of a choice of more downloads than the queue takes", async () => {
    api.list.mockResolvedValue({
      path: "/remote",
      entries: Array.from({ length: 201 }, (_, index) => ({
        name: `f${index}.txt`, path: `/remote/f${index}.txt`, type: "file" as const, size: 1, mode: "0644", modifiedAt: "", revision: `r${index}`,
      })),
    });
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    fireEvent.click(await screen.findByRole("checkbox", { name: "Select all entries" }));
    fireEvent.click(screen.getByRole("button", { name: "Actions for 201 selected items" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Download" }));
    expect(await screen.findByText(/up to 200 .* 201 /)).toBeVisible();
    expect(api.createTransfer).not.toHaveBeenCalled();
  });

  it("downloads folders as archives and changes permissions with the current revision", async () => {
    api.list.mockResolvedValue({
      path: "/remote",
      entries: [{ name: "project", path: "/remote/project", type: "directory", size: 0, mode: "drwxr-x---", modifiedAt: "2026-08-24T10:00:00Z", revision: "rev" }],
    });
    api.chmod.mockResolvedValue(undefined);
    render(<SFTPPanel aliases={["edge"]} />);
    await chooseHost("edge");
    await userEvent.click(await screen.findByRole("button", { name: "project" }));

    await userEvent.click(screen.getByRole("button", { name: "Actions for project" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Download" }));
    await waitFor(() => expect(api.streamDownload).toHaveBeenCalledWith({ alias: "edge", jobId: expect.any(String), remotePath: "/remote/project", directory: true }, expect.objectContaining({ signal: expect.any(AbortSignal) })));
    await userEvent.click(screen.getByRole("button", { name: "Actions for project" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Change permissions" }));
    const dialog = screen.getByRole("dialog", { name: "Change permissions" });
    expect(within(dialog).getByRole("textbox", { name: "Permissions (octal, for example 640)" })).toHaveValue("750");
    await userEvent.click(within(dialog).getByRole("button", { name: "Review changes" }));
    const confirmation = await screen.findByRole("dialog", { name: "Confirm permission changes" });
    expect(permissions.apply).not.toHaveBeenCalled();
    expect(within(confirmation).getByRole("button", { name: "Cancel" })).toHaveFocus();
    await userEvent.click(within(confirmation).getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(permissions.apply).toHaveBeenCalledWith(expect.objectContaining({ alias: "edge", selection: {
      entries: [{ path: "/remote/project", expectedRevision: "rev" }], options: { fileMode: "750", directoryMode: "750", recursive: false },
    } })));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    await userEvent.click(screen.getByRole("button", { name: "Actions for project" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Change permissions recursively" }));
    const recursiveDialog = screen.getByRole("dialog", { name: "Change permissions recursively" });
    expect(within(recursiveDialog).getByRole("checkbox", { name: "Apply to folder contents recursively" })).toBeChecked();
    await userEvent.click(within(recursiveDialog).getByRole("button", { name: "Review changes" }));
    await userEvent.click(within(await screen.findByRole("dialog", { name: "Confirm permission changes" })).getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(permissions.apply).toHaveBeenLastCalledWith(expect.objectContaining({ alias: "edge", selection: {
      entries: [{ path: "/remote/project", expectedRevision: "rev" }], options: { fileMode: "750", directoryMode: "750", recursive: true },
    } })));
  });
  it("tells the parent of a new sort order once per click, even when StrictMode calls updaters twice", async () => {
    api.list.mockResolvedValue({
      path: "/remote",
      entries: [{ name: "notes.txt", path: "/remote/notes.txt", type: "file", size: 12, mode: "0644", modifiedAt: "2026-08-24T11:00:00Z", revision: "notes" }],
    });
    const onSortChange = vi.fn();
    render(<StrictMode><SFTPPanel aliases={["edge"]} onSortChange={onSortChange} /></StrictMode>);
    await chooseHost("edge");
    const table = await screen.findByRole("table");

    await userEvent.click(within(table).getByRole("button", { name: /Size.*sort ascending/ }));

    expect(onSortChange).toHaveBeenCalledTimes(1);
    expect(onSortChange).toHaveBeenCalledWith({ key: "size", direction: "ascending" });
  });
  describe("narrow desktop pane", () => {
    // Split panes prioritize file names while Details retains complete metadata.
    const clientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    beforeEach(() => {
      Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 600 });
      api.list.mockResolvedValue({ path: "/remote", entries: [
        { name: "notes.txt", path: "/remote/notes.txt", type: "file", size: 12, mode: "0644", modifiedAt: "2026-08-24T11:00:00Z", revision: "notes" },
      ] });
    });
    afterEach(() => {
      if (clientWidth !== undefined) Object.defineProperty(HTMLElement.prototype, "clientWidth", clientWidth);
    });

    it("leaves the kind and the permissions to Details so that the names keep the width", async () => {
      render(<SFTPPanel aliases={["edge"]} />);
      await chooseHost("edge");
      const table = await screen.findByRole("table");
      for (const column of [/Name/, /Modified/, /Size/]) {
        expect(within(table).getByRole("columnheader", { name: column })).toBeInTheDocument();
      }
      for (const column of [/Type/, "Permissions"]) {
        expect(within(table).queryByRole("columnheader", { name: column })).not.toBeInTheDocument();
      }
      await userEvent.dblClick(within(table).getByRole("button", { name: "notes.txt" }));
      const details = screen.getByRole("dialog", { name: "Details for notes.txt" });
      expect(await within(details).findByText(/^0644 \(/)).toBeVisible();
      expect(within(details).getByText("File")).toBeVisible();
      expect(screen.queryByRole("list", { name: "File list" })).not.toBeInTheDocument();
    });

    it("絞り込み中に行を選ぶと、絞り込み中の印が出て、押すと選んだまま絞り込みの欄に戻る", async () => {
      render(<SFTPPanel aliases={["edge"]} />);
      await chooseHost("edge");
      await userEvent.click(await screen.findByRole("button", { name: "notes.txt" }));
      expect(screen.queryByRole("button", { name: /^Filtered by/ })).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Clear selection" }));

      await userEvent.type(screen.getByRole("searchbox", { name: "Filter entries" }), "notes");
      await userEvent.click(screen.getByRole("button", { name: "notes.txt" }));
      await userEvent.click(screen.getByRole("button", { name: "Filtered by notes" }));

      const field = screen.getByRole("searchbox", { name: "Filter entries" });
      expect(field).toHaveFocus();
      expect(field).toHaveValue("notes");
      expect(screen.getByRole("button", { name: "Actions for notes.txt" })).toBeVisible();

      await userEvent.click(screen.getByRole("button", { name: "notes.txt" }));
      expect(screen.getByTitle("Selected: notes.txt")).toBeVisible();
      expect(screen.getByRole("button", { name: "Filtered by notes" })).toBeVisible();
    });
  });

  describe("mobile file browsing", () => {
    beforeEach(() => {
      vi.stubGlobal("matchMedia", vi.fn((query: string) => ({
        matches: query === mobileViewportQuery, media: query,
        addEventListener: vi.fn(), removeEventListener: vi.fn(),
      })));
      api.list.mockResolvedValue({ path: "/remote", entries: [
        { name: "project", path: "/remote/project", type: "directory", size: 0, mode: "0755", modifiedAt: "2026-08-24T10:00:00Z", revision: "project" },
        { name: "notes.txt", path: "/remote/notes.txt", type: "file", size: 12, mode: "0644", modifiedAt: "2026-08-24T11:00:00Z", revision: "notes" },
      ] });
    });
    afterEach(() => vi.unstubAllGlobals());

    it("opens folders with one tap and blocks stale rows while showing the destination", async () => {
      render(<SFTPPanel aliases={["edge"]} />);
      await chooseHost("edge");
      const project = await screen.findByRole("button", { name: "project" });
      let finish: ((value: { path: string; entries: [] }) => void) | undefined;
      api.list.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
      await userEvent.click(project);
      expect(api.list).toHaveBeenLastCalledWith("edge", "/remote/project");
      expect(screen.getByText("Reading the remote directory…")).toBeVisible();
      expect(screen.getByText("/remote/project")).toBeVisible();
      expect(screen.getByTestId("sftp-file-list")).toHaveAttribute("inert");
      expect(project).toBeDisabled();
      fireEvent.click(project);
      expect(api.list).toHaveBeenCalledTimes(2);
      finish?.({ path: "/remote/project", entries: [] });
      await waitFor(() => expect(screen.getByTestId("sftp-current-path")).toHaveAttribute("data-path", "/remote/project"));
      expect(screen.getByTestId("sftp-file-list")).not.toHaveAttribute("inert");
      expect(screen.queryByText("Reading the remote directory…")).not.toBeInTheDocument();
    });

    it("chooses rows only after a long press and otherwise previews files with one tap", async () => {
      render(<SFTPPanel aliases={["edge"]} />);
      await chooseHost("edge");
      const project = await screen.findByRole("button", { name: "project" });
      expect(screen.queryByRole("checkbox")).toBeNull();
      expect(await holdRow(project, "Select project")).toBeChecked();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "notes.txt" }));
      expect(screen.getByRole("checkbox", { name: "Select notes.txt" })).toBeChecked();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Clear selection" }));
      await userEvent.click(screen.getByRole("button", { name: "notes.txt" }));
      const dialog = await screen.findByRole("dialog", { name: "Details for notes.txt" });
      expect(await within(dialog).findByText("hello")).toBeVisible();
      expect(within(dialog).getByText("Properties")).toBeVisible();
      expect(within(dialog).getByText("/remote/notes.txt")).not.toBeVisible();
      await userEvent.click(within(dialog).getByText("Properties"));
      expect(within(dialog).getByText("/remote/notes.txt")).toBeVisible();
    });

    it("offers deletion after selecting filtered files and folders and queues them only after confirmation", async () => {
      const addRemoteTransfers = vi.spyOn(sftpTransferManager, "addRemoteTransfers").mockResolvedValue(["delete-project", "delete-notes"]);
      const onQueueOpen = vi.fn();
      render(<SFTPPanel aliases={["edge"]} onQueueOpen={onQueueOpen} />);
      await chooseHost("edge");
      await userEvent.click(screen.getByRole("button", { name: "Search files" }));
      await userEvent.type(screen.getByRole("searchbox", { name: "Filter entries" }), "notes");
      await holdRow(screen.getByRole("button", { name: "notes.txt" }), "Select notes.txt");

      expect(screen.getByRole("button", { name: "Filtered by notes" })).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Actions for notes.txt" }));
      await userEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
      const fileDialog = screen.getByRole("dialog", { name: "Delete 1 item from edge?" });
      expect(fileDialog).toHaveTextContent("/remote/notes.txt");
      expect(addRemoteTransfers).not.toHaveBeenCalled();
      await userEvent.click(within(fileDialog).getByRole("button", { name: "Cancel" }));
      expect(screen.getByRole("checkbox", { name: "Select notes.txt" })).toBeChecked();

      await userEvent.click(screen.getByRole("button", { name: "Filtered by notes" }));
      await userEvent.clear(screen.getByRole("searchbox", { name: "Filter entries" }));
      await userEvent.click(screen.getByRole("button", { name: "project" }));
      await userEvent.click(screen.getByRole("button", { name: "Actions for 2 selected items" }));
      await userEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
      const batchDialog = screen.getByRole("dialog", { name: "Delete 2 items from edge?" });
      expect(batchDialog).toHaveTextContent("Folders and everything inside them will be deleted.");
      expect(batchDialog).toHaveTextContent("/remote/project");
      expect(batchDialog).toHaveTextContent("/remote/notes.txt");
      expect(addRemoteTransfers).not.toHaveBeenCalled();
      await userEvent.click(within(batchDialog).getByRole("button", { name: "Delete" }));
      expect(addRemoteTransfers).toHaveBeenCalledOnce();
      expect(addRemoteTransfers).toHaveBeenCalledWith([
        expect.objectContaining({ sourceAlias: "edge", sourcePath: "/remote/project", kind: "folder" }),
        expect.objectContaining({ sourceAlias: "edge", sourcePath: "/remote/notes.txt", kind: "file" }),
      ], "delete");
      expect(onQueueOpen).toHaveBeenCalledOnce();
    });

    it("絞り込み中に行を選ぶと、検索のボタンが絞り込み中の印になり、押すと選んだまま絞り込みの欄に戻る", async () => {
      render(<SFTPPanel aliases={["edge"]} />);
      await chooseHost("edge");
      await userEvent.click(screen.getByRole("button", { name: "Search files" }));
      await userEvent.type(screen.getByRole("searchbox", { name: "Filter entries" }), "notes");
      await holdRow(screen.getByRole("button", { name: "notes.txt" }), "Select notes.txt");
      await userEvent.click(screen.getByRole("button", { name: "Filtered by notes" }));

      const field = screen.getByRole("searchbox", { name: "Filter entries" });
      expect(field).toHaveFocus();
      expect(field).toHaveValue("notes");
      await userEvent.clear(field);
      expect(screen.getByRole("checkbox", { name: "Select notes.txt" })).toBeChecked();
      await userEvent.click(screen.getByRole("button", { name: "project" }));
      expect(screen.getByRole("button", { name: "Search files" })).toBeVisible();
    });

    it("keeps only what is done to the folder itself in the folder sheet", async () => {
      render(<SFTPPanel aliases={["edge"]} onOpenTerminal={vi.fn()} />);
      await chooseHost("edge");
      expect(screen.queryByRole("searchbox", { name: "Filter entries" })).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Folder actions" }));
      const sheet = screen.getByRole("dialog", { name: "Folder actions" });
      expect(within(sheet).getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
        "New folder", "New empty file", "Create symbolic link", "Upload", "Upload folder", "Open Terminal here", "Copy full path",
      ]);
    });

    it("says how much space is left in the folder sheet, not under the list", async () => {
      vi.spyOn(remoteMetadataApi, "filesystemSpace").mockResolvedValue({ availableBytes: "2048", totalBytes: "4096" } as never);
      render(<SFTPPanel aliases={["edge"]} />);
      await chooseHost("edge");
      await screen.findByRole("button", { name: "notes.txt" });
      expect(screen.queryByText(/^Available:/u)).toBeNull();
      await userEvent.click(screen.getByRole("button", { name: "Folder actions" }));
      expect(await within(screen.getByRole("dialog", { name: "Folder actions" })).findByText(/^Available:/u)).toBeVisible();
    });

    it("sorts from the head of the list and reads the folder again from there", async () => {
      render(<SFTPPanel aliases={["edge"]} />);
      await chooseHost("edge");
      await screen.findByRole("button", { name: "notes.txt" });
      const rowNames = () => within(screen.getByRole("list", { name: "File list" })).getAllByRole("button").map((row) => row.getAttribute("aria-label"));
      expect(rowNames()).toEqual(["notes.txt", "project"]);

      await userEvent.click(screen.getByRole("button", { name: "Sorted by Name" }));
      const sheet = screen.getByRole("dialog", { name: "Sort" });
      expect(within(sheet).getByRole("menuitemradio", { name: "Name, sort descending" })).toBeChecked();
      await userEvent.click(within(sheet).getByRole("menuitemradio", { name: "Name, sort descending" }));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(rowNames()).toEqual(["project", "notes.txt"]);

      const reads = api.list.mock.calls.length;
      await userEvent.click(screen.getByRole("button", { name: "Refresh directory" }));
      await waitFor(() => expect(api.list.mock.calls.length).toBe(reads + 1));
    });

    it("moves back, home and to the root from under the opened path", async () => {
      api.list.mockImplementation((_alias: string, path?: string) => Promise.resolve({ path: path || "/remote", entries: [] }));
      render(<SFTPPanel aliases={["edge"]} />);
      await chooseHost("edge");
      const currentPath = await screen.findByTestId("sftp-current-path");
      await waitFor(() => expect(currentPath).toHaveAttribute("data-path", "/remote"));
      expect(screen.queryByRole("button", { name: "Root" })).toBeNull();

      await userEvent.click(currentPath);
      expect(screen.getByRole("button", { name: "Back" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Forward" })).toBeDisabled();
      await userEvent.click(screen.getByRole("button", { name: "Root" }));
      await waitFor(() => expect(screen.getByTestId("sftp-current-path")).toHaveAttribute("data-path", "/"));
      expect(screen.queryByRole("button", { name: "Root" })).toBeNull();

      await userEvent.click(screen.getByTestId("sftp-current-path"));
      await userEvent.click(screen.getByRole("button", { name: "Back" }));
      await waitFor(() => expect(screen.getByTestId("sftp-current-path")).toHaveAttribute("data-path", "/remote"));

      await userEvent.click(screen.getByTestId("sftp-current-path"));
      await userEvent.click(screen.getByRole("button", { name: "Home" }));
      await waitFor(() => expect(api.list).toHaveBeenLastCalledWith("edge", ""));
      expect(screen.queryByRole("button", { name: "Home" })).toBeNull();
    });

    it("previews a file under the same header as a terminal's preview, with the whole name and a close icon", async () => {
      const name = "IMG_20261103_120000_with_a_long_name.png";
      api.list.mockResolvedValue({ path: "/remote", entries: [{ name, path: `/remote/${name}`, type: "file", size: 10, mode: "-rw-r--r--", modifiedAt: "2026-08-24T10:00:00Z", revision: "r" }] });
      api.previewFile.mockResolvedValue({ contentType: "image/png", revision: "r", blob: new Blob(["png"], { type: "image/png" }) });
      render(<SFTPPanel aliases={["edge"]} />);
      await chooseHost("edge");
      await userEvent.click(await screen.findByRole("button", { name }));

      const dialog = await screen.findByRole("dialog", { name: `Details for ${name}` });
      await within(dialog).findByRole("img", { name });
      expect(within(dialog).getByRole("heading", { level: 2 })).toHaveTextContent(name);
      expect(within(dialog).getByRole("heading", { level: 2 })).not.toHaveClass("truncate");
      expect(within(dialog).getByRole("button", { name: "Close" }).querySelector('[data-icon="close"]')).not.toBeNull();
      expect(within(dialog).getByRole("button", { name: "Download" })).toBeEnabled();
      // The picture fills the screen, and the header is laid over it.
      expect(within(dialog).getByRole("group", { name: "Preview" })).toHaveClass("bg-black");
      expect(within(dialog).getByRole("heading", { level: 2 }).closest(".absolute")).not.toBeNull();
    });

    it("shows the whole path, since the tab above it already names the folder", async () => {
      render(<SFTPPanel aliases={["edge"]} />);
      await chooseHost("edge");
      expect(await screen.findByTestId("sftp-current-path")).toHaveTextContent("/remote");
    });

    it("chooses every row from the menu of the rows chosen", async () => {
      render(<SFTPPanel aliases={["edge"]} />);
      await chooseHost("edge");
      await holdRow(await screen.findByRole("button", { name: "notes.txt" }), "Select notes.txt");
      await userEvent.click(screen.getByRole("button", { name: "Actions for notes.txt" }));
      await userEvent.click(within(screen.getByRole("dialog", { name: "Actions for notes.txt" })).getByRole("menuitem", { name: "Select all entries" }));
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(screen.getByRole("checkbox", { name: "Select project" })).toBeChecked();
      await userEvent.click(screen.getByRole("button", { name: "Actions for 2 selected items" }));
      expect(screen.getByRole("dialog", { name: "Actions for 2 selected items" })).toBeVisible();
      expect(screen.getByRole("menuitem", { name: "Download" })).toBeEnabled();
      await userEvent.keyboard("{Escape}");
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    it("opens search options on demand and retains the mode when reopened", async () => {
      render(<SFTPPanel aliases={["edge"]} />);
      await chooseHost("edge");
      expect(screen.queryByRole("combobox", { name: "Search mode" })).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Search files" }));
      expect(screen.getByRole("searchbox", { name: "Filter entries" })).toHaveFocus();
      await userEvent.click(screen.getByRole("button", { name: "Search mode" }));
      await userEvent.selectOptions(screen.getByRole("combobox", { name: "Search mode" }), "content");
      await userEvent.click(within(screen.getByRole("dialog", { name: "Search mode" })).getByRole("button", { name: "Close" }));
      expect(screen.getByRole("searchbox", { name: "Text to find in files" })).toBeVisible();
      await userEvent.click(screen.getByRole("button", { name: "Close" }));
      expect(screen.queryByRole("combobox", { name: "Search mode" })).not.toBeInTheDocument();
      expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "notes.txt" })).toBeVisible();
      await userEvent.click(screen.getByRole("button", { name: "Search files" }));
      await userEvent.click(screen.getByRole("button", { name: "Search mode" }));
      expect(screen.getByRole("combobox", { name: "Search mode" })).toHaveValue("content");
    });

    it("keeps search cancellation available after closing the mobile search input", async () => {
      let finish!: (found: unknown) => void;
      api.search.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
      render(<SFTPPanel aliases={["edge"]} />);
      await chooseHost("edge");
      await userEvent.click(screen.getByRole("button", { name: "Search files" }));
      await userEvent.type(screen.getByRole("searchbox", { name: "Filter entries" }), "needle{Enter}");
      const request = api.search.mock.calls.at(-1)?.[0] as { signal: AbortSignal };
      await userEvent.click(screen.getByRole("button", { name: "Close" }));
      expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
      await userEvent.click(screen.getByRole("button", { name: "Stop search" }));
      expect(request.signal.aborted).toBe(true);
      finish({ path: "/remote", query: "needle", entries: [], truncated: false });
      await waitFor(() => expect(screen.queryByRole("button", { name: "Stop search" })).not.toBeInTheDocument());
      expect(screen.getByRole("button", { name: "notes.txt" })).toBeVisible();
    });
  });

});
