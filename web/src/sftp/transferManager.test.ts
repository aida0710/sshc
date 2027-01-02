import { AndroidSaveCancelled } from "../android/native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeWebLocks } from "../testing/webLocks";
import { localStorageKeys } from "../ui/browserStorageKeys";
import { ApiError } from "../api/client";
import { DownloadConnections } from "../api/downloadConnections";
import type { BrowserSave } from "../ui/saveFile";
import type {
  CreateTransferJob,
  DownloadStream,
  ResumableUpload,
  StreamDownloadOptions,
  TransferJob,
  TransferJobAction,
  UploadChunk,
  UploadCompletion,
  UploadStart,
  UploadTarget,
} from "./api";
import { minimumDownloadCheckpointBytes } from "./downloadCheckpointInterval";
import { browserSaveRetentionMs } from "./downloadPlane";
import { SFTPTransferManager, queuesToFollow } from "./transferManager";
import { maxTransferJobs } from "./transferSelectionLimit";
import { uploadChunkBytes } from "./uploadFingerprint";

// Exercise the same waiting transition without a production one-second backoff.
const testReconnectDelayMs = 10;

// 開始を繰り返し頼んでいないことを見る長さ。頼み直すなら、答えが返るたびにすぐ次を送るので、この間に何度も送る。
const repeatedStartWatchMs = 50;

function engineAPI(overrides: Record<string, unknown> = {}) {
  const jobs = new Map<string, TransferJob>();
  const now = () => new Date().toISOString();
  const allowedActions = (status: TransferJob["status"], problem = ""): TransferJob["allowedActions"] => {
    if (problem === "sftp_reconciliation_required" && status !== "running" && status !== "reconnecting") return ["cancel"];
    if (status === "queued" || status === "running" || status === "reconnecting") return ["pause", "cancel"];
    if (status === "paused" || status === "reattach" || status === "needs_overwrite") return ["resume", "cancel"];
    if (status === "failed") return ["retry", "cancel", "remove"];
    if (status === "completed" || status === "cancelled") return ["remove"];
    return [];
  };
  const recoverySettings = { autoReconnect: false, maxReconnectAttempts: 0, maxConcurrent: 2 };
  const createTransfer = vi.fn(async (input: CreateTransferJob): Promise<TransferJob> => {
    const existing = jobs.get(input.id);
    if (existing !== undefined) return existing;
    const job: TransferJob = {
      sourceAlias: "", sourcePath: "", operation: "", ...input,
      transferredBytes: 0, bytesPerSecond: 0, remainingSeconds: -1, status: "queued", allowedActions: ["pause", "cancel"],
      attempt: 1, reconnectAttempt: 0, reconnectAt: "", problem: "", expectedRevision: "", sourceFingerprint: "", overwrite: false,
      downloadRevision: "", downloadParts: [], createdAt: now(), updatedAt: now(),
    };
    jobs.set(job.id, job);
    return job;
  });
  const updateTransfer = vi.fn(async (
    id: string,
    action: TransferJobAction,
    options: { transferredBytes?: number; problem?: string; resetProgress?: boolean } = {},
  ): Promise<TransferJob> => {
    const current = jobs.get(id);
    if (current === undefined) throw new Error("sftp_transfer_not_found");
    // 先に届いた一時停止やキャンセルのあとの start は、sshcエンジンが断る。
    if (action === "start" && current.status !== "queued" && current.status !== "reconnecting") throw new Error("sftp_transfer_state");
    const statuses: Partial<Record<TransferJobAction, TransferJob["status"]>> = {
      start: "running", reconnect: "reconnecting", pause: "paused", resume: "queued", retry: "queued", cancel: "cancelled",
      complete: "completed", fail: "failed", needs_overwrite: "needs_overwrite",
    };
    const status = statuses[action] ?? current.status;
    const problem = action === "fail" ? options.problem ?? "sftp_failed" : action === "retry" ? "" : current.problem;
    const updated: TransferJob = {
      ...current, status,
      reconnectAttempt: action === "reconnect" ? current.reconnectAttempt + 1 : current.reconnectAttempt,
      reconnectAt: action === "reconnect" ? new Date(Date.now() + testReconnectDelayMs).toISOString() : "",
      allowedActions: allowedActions(status, problem),
      attempt: action === "retry" ? current.attempt + 1 : current.attempt,
      problem,
      overwrite: action === "resume" && current.status === "needs_overwrite" ? true : current.overwrite,
      ...(options.resetProgress ? { transferredBytes: 0, downloadRevision: "" } : {}),
      ...(options.transferredBytes === undefined ? {} : { transferredBytes: options.transferredBytes }),
      updatedAt: now(),
    };
    jobs.set(id, updated);
    return updated;
  });
  return {
    jobs,
    recoverySettings,
    downloadConnections: new DownloadConnections(),
    listTransfers: vi.fn(async () => ({ clearCompletedAfterSeconds: 0, processingStopped: false, largeFileThresholdBytes: 100 << 20, largeFileParallelism: 4, largeFileChunkBytes: 32 << 20, speedLimitBytesPerSecond: 0, ...recoverySettings, jobs: [...jobs.values()] })),
    moveTransfer: vi.fn(async () => ({ clearCompletedAfterSeconds: 0, processingStopped: false, largeFileThresholdBytes: 100 << 20, largeFileParallelism: 4, largeFileChunkBytes: 32 << 20, speedLimitBytesPerSecond: 0, ...recoverySettings, jobs: [...jobs.values()] })),
    createTransfer,
    updateTransfer,
    clearFinishedTransfers: vi.fn(async () => {
      for (const [id, job] of jobs) if (job.status === "completed" || job.status === "cancelled") jobs.delete(id);
    }),
    removeTransfer: vi.fn(async (id: string) => { jobs.delete(id); }),
    checkpointDownload: vi.fn(async (id: string, offset: number, revision: string) => {
      const current = jobs.get(id);
      if (current === undefined) throw new Error("sftp_transfer_not_found");
      const updated = { ...current, transferredBytes: offset, downloadRevision: revision };
      jobs.set(id, updated);
      return updated;
    }),
    startUpload: vi.fn(async ({ id, remotePath: path, size }: UploadStart) => ({
      id, path, offset: 0, size, expectedRevision: "absent", completedRanges: [] as ResumableUpload["completedRanges"], parallelism: 1, chunkBytes: 32 << 20,
    })),
    appendUpload: vi.fn(async ({ id, remotePath: path, offset, total, chunk, range }: UploadChunk): Promise<ResumableUpload> => (range
      ? {
        id, path, offset: offset + chunk.size, size: total, expectedRevision: "absent",
        completedRanges: [{ offset, size: chunk.size }], parallelism: 4, chunkBytes: 8 << 20,
      }
      : { id, path, offset: total, size: total, expectedRevision: "", completedRanges: [], parallelism: 1, chunkBytes: 32 << 20 })),
    completeUpload: vi.fn(async ({ id, size }: UploadCompletion) => {
      const current = jobs.get(id);
      if (current !== undefined) jobs.set(id, { ...current, status: "completed", allowedActions: [], transferredBytes: size, remainingSeconds: 0 });
    }),
    cancelUpload: vi.fn(async ({ id }: UploadTarget) => {
      const current = jobs.get(id);
      if (current !== undefined) jobs.set(id, { ...current, status: "cancelled", allowedActions: [], problem: "" });
    }),
    streamDownload: vi.fn(async (_download: DownloadStream, options: StreamDownloadOptions): Promise<{ bytes: number; total: number | null }> => {
      options.onRevision?.('"revision"');
      await options.onChunk(new TextEncoder().encode("data"), 4);
      return { bytes: 4, total: 4 };
    }),
    // Resolves as Android does: every byte is in the saved file on return.
    saveDownload: vi.fn(async (_remotePath: string, _directory: boolean, _parts: BlobPart[]): Promise<BrowserSave | null> => null),
    ...overrides,
  };
}

// The origin private file system, held in memory, as the download part files
// see it.
function privateFileSystem(openedForWriting: string[] = []) {
  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  const root = {
    async *values() {
      for (const name of [...files.keys()]) yield { name };
    },
    getFileHandle: vi.fn(async (name: string) => {
      if (!files.has(name)) files.set(name, new Uint8Array());
      return {
        getFile: async () => new File([files.get(name) ?? new Uint8Array()], name),
        createWritable: async () => {
          openedForWriting.push(name);
          let contents = files.get(name) ?? new Uint8Array();
          let position = 0;
          return {
            truncate: async (size: number) => { contents = contents.slice(0, size); },
            seek: async (offset: number) => { position = offset; },
            write: async (chunk: Uint8Array) => {
              const grown = new Uint8Array(Math.max(contents.length, position + chunk.length));
              grown.set(contents);
              grown.set(chunk, position);
              contents = grown;
              position += chunk.length;
            },
            close: async () => { files.set(name, contents); },
          };
        },
      };
    }),
    removeEntry: vi.fn(async (name: string) => { files.delete(name); }),
  };
  Object.defineProperty(globalThis.navigator, "storage", { configurable: true, value: { getDirectory: async () => root } });
  return files;
}

describe("SFTPTransferManager engine ownership", () => {
  beforeEach(() => {
    localStorage.clear();
    Object.defineProperty(globalThis.navigator, "storage", { configurable: true, value: undefined });
  });

  it("uses the engine list as the exact transfer snapshot and ignores browser storage", async () => {
    localStorage.setItem("sshc.sftp.transfer-manager.v3", JSON.stringify([{ id: "browser-only" }]));
    const api = engineAPI();
    await api.createTransfer({
      id: "transfer_engine1", batchId: "batch_engine001", batchName: "remote.bin", batchKind: "file",
      alias: "edge", direction: "download", kind: "file", name: "remote.bin", remotePath: "/remote.bin",
      totalBytes: 4, lastModified: 0,
    });
    const manager = new SFTPTransferManager(api, 0);
    await manager.reconcile();
    expect(manager.getSnapshot().map((job) => job.id)).toEqual(["transfer_engine1"]);
    expect(localStorage.getItem("sshc.sftp.transfer-manager.v3")).toContain("browser-only");
  });

  it("does not let a listing requested before a start put the running job back to queued", async () => {
    const api = engineAPI();
    await api.createTransfer({
      id: "transfer_stale001", batchId: "batch_stale00001", batchName: "remote.bin", batchKind: "file",
      alias: "edge", direction: "download", kind: "file", name: "remote.bin", remotePath: "/remote.bin",
      totalBytes: 4, lastModified: 0,
    });
    // The engine holds new transfers, so the manager adopts the queue without
    // starting anything by itself; the start below is the only one.
    const held = { ...(await api.listTransfers()), processingStopped: true };
    api.listTransfers.mockResolvedValue(held);
    const manager = new SFTPTransferManager(api, 0);
    await manager.reconcile();
    expect(manager.getSnapshot()[0]?.status).toBe("queued");
    // A poll captured the listing while the job was still queued, then a start
    // answered before that listing arrived. The listing is the older fact and
    // must not win, or the browser would re-start an already running job.
    const started = await api.updateTransfer("transfer_stale001", "start");
    expect(started.status).toBe("running");
    const staleListing = manager.reconcile();
    manager["ledger"].replaceServer(started);
    await staleListing;
    expect(manager.getSnapshot()[0]?.status).toBe("running");
  });

  it("counts a waiting upload as this page's transfer while the page holds its File", async () => {
    const api = engineAPI();
    const manager = new SFTPTransferManager(api, 0);
    await manager.addDownload({ alias: "edge", remotePath: "/queued.bin", kind: "file", totalBytes: 4 });
    expect(manager.hasBrowserTransfers()).toBe(false);
    await manager.addUploads([{ alias: "edge", remotePath: "/a.txt", localName: "a.txt", file: new File(["a"], "a.txt") }]);
    expect(manager.hasBrowserTransfers()).toBe(true);
    const upload = manager.getSnapshot().find((job) => job.direction === "upload")!;
    await manager.pause(upload.id);
    expect(manager.hasBrowserTransfers()).toBe(false);
  });

  it("keeps following the queue of an engine behind the one shown while this page uploads to it, and leaves an idle one alone", async () => {
    const shown = new SFTPTransferManager(engineAPI(), 0);
    const uploading = new SFTPTransferManager(engineAPI(), 0);
    const idle = new SFTPTransferManager(engineAPI(), 0);
    await uploading.addUploads([{ alias: "edge", remotePath: "/a.txt", localName: "a.txt", file: new File(["a"], "a.txt") }]);
    await idle.addDownload({ alias: "edge", remotePath: "/queued.bin", kind: "file", totalBytes: 4 });

    expect(queuesToFollow(shown, [shown, uploading, idle])).toEqual([shown, uploading]);
    // The queue shown is followed whatever it holds.
    expect(queuesToFollow(idle, [shown, uploading, idle])).toEqual([idle, uploading]);
  });

  it("names a transfer of several items in the language of whoever starts it", async () => {
    localStorage.setItem(localStorageKeys.locale, "ja");
    const api = engineAPI();
    const manager = new SFTPTransferManager(api, 0);
    const copyOf = (name: string) => ({
      sourceAlias: "edge", sourcePath: `/${name}`, targetAlias: "edge", targetPath: `/copy/${name}`, kind: "file" as const, name, totalBytes: 1,
    });
    await manager.addRemoteTransfers([copyOf("a.txt"), copyOf("b.txt"), copyOf("c.txt")], "copy");
    expect(api.createTransfer).toHaveBeenCalledWith(expect.objectContaining({ batchName: "3件の項目" }));
  });

  it("sends an upload whose file has no modification time as not known", async () => {
    // Android WebView gives a file picked through a content URI this time.
    const file = new File(["a"], "picked.txt", { lastModified: -11644473600000 });
    const api = engineAPI();
    const manager = new SFTPTransferManager(api, 0);
    await manager.addUploads([{ alias: "edge", remotePath: "/picked.txt", localName: "picked.txt", file }]);
    expect(api.createTransfer).toHaveBeenCalledWith(expect.objectContaining({ lastModified: 0 }));
  });

  it("counts a download as this page's transfer only while the page runs it", async () => {
    let finishStream = () => {};
    const api = engineAPI({
      streamDownload: vi.fn(async (_download: DownloadStream, options: StreamDownloadOptions) => {
        options.onRevision?.('"revision"');
        await new Promise<void>((resolve) => { finishStream = resolve; });
        await options.onChunk(new TextEncoder().encode("data"), 4);
        return { bytes: 4, total: 4 };
      }),
    });
    const manager = new SFTPTransferManager(api);
    await manager.addDownload({ alias: "edge", remotePath: "/remote.bin", kind: "file", totalBytes: 4 });
    await vi.waitFor(() => expect(api.streamDownload).toHaveBeenCalled());
    expect(manager.hasBrowserTransfers()).toBe(true);
    finishStream();
    await vi.waitFor(() => expect(manager.getSnapshot()[0]?.status).toBe("completed"));
    expect(manager.hasBrowserTransfers()).toBe(false);
  });

  it("keeps a download added while an older listing was on its way", async () => {
    const api = engineAPI();
    const emptyListing = { ...(await api.listTransfers()), processingStopped: true };
    let answerListing = (_listing: typeof emptyListing) => {};
    api.listTransfers.mockImplementationOnce(() => new Promise((resolve) => { answerListing = resolve; }));
    const manager = new SFTPTransferManager(api, 0);
    const staleListing = manager.reconcile();
    const id = await manager.addDownload({ alias: "edge", remotePath: "/remote.bin", kind: "file", totalBytes: 4 });
    answerListing(emptyListing);
    await staleListing;
    expect(manager.getSnapshot().map((job) => job.id)).toEqual([id]);
  });

  it("does not bring back removed jobs from a listing requested before the removal", async () => {
    const api = engineAPI();
    for (const id of ["transfer_failed01", "transfer_done0001"]) {
      await api.createTransfer({
        id, batchId: `batch_${id}`, batchName: "remote.bin", batchKind: "file",
        alias: "edge", direction: "download", kind: "file", name: "remote.bin", remotePath: `/${id}`,
        totalBytes: 4, lastModified: 0,
      });
    }
    await api.updateTransfer("transfer_failed01", "fail");
    await api.updateTransfer("transfer_done0001", "complete");
    const manager = new SFTPTransferManager(api, 0);
    await manager.reconcile();
    const olderListing = await api.listTransfers();
    let answerListing = (_listing: typeof olderListing) => {};
    api.listTransfers.mockImplementationOnce(() => new Promise((resolve) => { answerListing = resolve; }));
    const staleListing = manager.reconcile();
    await manager.remove("transfer_failed01");
    await manager.clearFinished();
    answerListing(olderListing);
    await staleListing;
    expect(manager.getSnapshot()).toEqual([]);
  });

  it("registers an upload in the engine before starting its data plane", async () => {
    const api = engineAPI();
    const manager = new SFTPTransferManager(api);
    await manager.addUploads([{
      alias: "edge", remotePath: "/file.txt", localName: "file.txt", file: new File(["data"], "file.txt"),
    }]);
    await vi.waitFor(() => expect(manager.getSnapshot()[0]?.status).toBe("completed"));
    expect(api.createTransfer.mock.invocationCallOrder[0]).toBeLessThan(api.startUpload.mock.invocationCallOrder[0]!);
    expect(api.createTransfer).toHaveBeenCalledWith(expect.objectContaining({
      batchName: "file.txt", batchKind: "file", lastModified: expect.any(Number),
    }));
  });

  it("uploads one large file as independent ranges and resumes completed ranges", async () => {
    const api = engineAPI();
    api.startUpload.mockImplementation(async ({ id, remotePath: path, size }) => ({
      id, path, offset: 2, size, expectedRevision: "absent",
      completedRanges: [{ offset: 0, size: 2 }], parallelism: 2, chunkBytes: 2,
    }));
    const acknowledged: Array<{ offset: number; body: string }> = [];
    api.appendUpload.mockImplementation(async ({ id, remotePath: path, offset, total, chunk }) => {
      acknowledged.push({ offset, body: await chunk.text() });
      return {
        id, path, offset: 2 + acknowledged.reduce((sum, range) => sum + range.body.length, 0), size: total,
        expectedRevision: "absent", completedRanges: [{ offset: 0, size: 2 }, { offset, size: chunk.size }],
        parallelism: 2, chunkBytes: 2,
      };
    });
    const manager = new SFTPTransferManager(api);
    await manager.addUploads([{
      alias: "edge", remotePath: "/large.bin", localName: "large.bin", file: new File(["abcdefgh"], "large.bin"),
    }]);
    await vi.waitFor(() => expect(manager.getSnapshot()[0]?.status).toBe("completed"));
    expect(api.appendUpload.mock.calls.every(([chunk]) => chunk.range)).toBe(true);
    expect(acknowledged.sort((left, right) => left.offset - right.offset)).toEqual([
      { offset: 2, body: "cd" }, { offset: 4, body: "ef" }, { offset: 6, body: "gh" },
    ]);
    expect(api.completeUpload).toHaveBeenCalledWith({
      alias: "edge", id: expect.any(String), remotePath: "/large.bin", size: 8, expectedRevision: "absent",
      sourceFingerprint: expect.stringMatching(/^tree-sha256:/),
      signal: expect.any(AbortSignal),
    });
  });

  it("registers downloads in the engine and mirrors engine progress", async () => {
    const api = engineAPI();
    const manager = new SFTPTransferManager(api);
    await manager.addDownload({ alias: "edge", remotePath: "/remote.bin", kind: "file", totalBytes: 4 });
    await vi.waitFor(() => expect(manager.getSnapshot()[0]?.status).toBe("completed"));
    expect(api.createTransfer.mock.invocationCallOrder[0]).toBeLessThan(api.updateTransfer.mock.invocationCallOrder[0]!);
    expect(api.checkpointDownload).toHaveBeenCalledWith(expect.any(String), 4, '"revision"');
    expect(api.saveDownload).toHaveBeenCalledOnce();
  });

  it("cancels a download whose save destination the person left without choosing, instead of failing it", async () => {
    const files = privateFileSystem();
    const api = engineAPI({ saveDownload: vi.fn(async (): Promise<BrowserSave | null> => { throw new AndroidSaveCancelled(); }) });
    const manager = new SFTPTransferManager(api);
    const id = await manager.addDownload({ alias: "edge", remotePath: "/remote.bin", kind: "file", totalBytes: 4 });
    await vi.waitFor(() => expect(manager.getSnapshot()[0]?.status).toBe("cancelled"));
    expect(api.updateTransfer).not.toHaveBeenCalledWith(id, "fail", expect.anything());
    await vi.waitFor(() => expect(files.has(`sshc-sftp-${id}.part`)).toBe(false));
  });

  it("keeps a finished download's part file for the browser's save until the job is cleared", async () => {
    const files = privateFileSystem();
    const release = vi.fn();
    const api = engineAPI({ saveDownload: vi.fn(async (): Promise<BrowserSave | null> => ({ release })) });
    const manager = new SFTPTransferManager(api);
    const id = await manager.addDownload({ alias: "edge", remotePath: "/remote.bin", kind: "file", totalBytes: 4 });
    await vi.waitFor(() => expect(manager.getSnapshot()[0]?.status).toBe("completed"));
    await manager.reconcile();
    expect(files.has(`sshc-sftp-${id}.part`)).toBe(true);
    expect(release).not.toHaveBeenCalled();
    await manager.clearFinished();
    expect(release).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(files.has(`sshc-sftp-${id}.part`)).toBe(false));
  });

  it("keeps the part file a browser's save still reads from the queues of other tabs and engines", async () => {
    const files = privateFileSystem();
    Object.defineProperty(globalThis.navigator, "locks", { configurable: true, value: fakeWebLocks() });
    try {
      const api = engineAPI({ saveDownload: vi.fn(async (): Promise<BrowserSave | null> => ({ release: vi.fn() })) });
      const saving = new SFTPTransferManager(api);
      const id = await saving.addDownload({ alias: "edge", remotePath: "/remote.bin", kind: "file", totalBytes: 4 });
      await vi.waitFor(() => expect(saving.getSnapshot()[0]?.status).toBe("completed"));

      // 同じ一覧を読む別のタブと、この転送を知らない別のsshcエンジンの一覧。
      await new SFTPTransferManager(api).reconcile();
      await new SFTPTransferManager(engineAPI()).reconcile();
      expect(files.has(`sshc-sftp-${id}.part`)).toBe(true);

      await saving.clearFinished();
      await vi.waitFor(() => expect(files.has(`sshc-sftp-${id}.part`)).toBe(false));
    } finally {
      Object.defineProperty(globalThis.navigator, "locks", { configurable: true, value: undefined });
    }
  });

  it("lets go of a finished download's save after the retention even while the job stays listed", async () => {
    const files = privateFileSystem();
    const release = vi.fn();
    let clock = 1_000;
    const api = engineAPI({ saveDownload: vi.fn(async (): Promise<BrowserSave | null> => ({ release })) });
    const manager = new SFTPTransferManager(api, 2, () => clock);
    const id = await manager.addDownload({ alias: "edge", remotePath: "/remote.bin", kind: "file", totalBytes: 4 });
    await vi.waitFor(() => expect(manager.getSnapshot()[0]?.status).toBe("completed"));
    clock += browserSaveRetentionMs - 1;
    await manager.reconcile();
    expect(release).not.toHaveBeenCalled();
    expect(files.has(`sshc-sftp-${id}.part`)).toBe(true);
    clock += 1;
    await manager.reconcile();
    expect(release).toHaveBeenCalledOnce();
    expect(files.has(`sshc-sftp-${id}.part`)).toBe(false);
    expect(manager.getSnapshot()[0]?.status).toBe("completed");
  });

  it("deletes a finished download's part file once the save has written every byte", async () => {
    const files = privateFileSystem();
    const api = engineAPI();
    const manager = new SFTPTransferManager(api);
    const id = await manager.addDownload({ alias: "edge", remotePath: "/remote.bin", kind: "file", totalBytes: 4 });
    await vi.waitFor(() => expect(manager.getSnapshot()[0]?.status).toBe("completed"));
    expect(files.has(`sshc-sftp-${id}.part`)).toBe(false);
  });

  it("deletes the part file a closed page left for the browser's save", async () => {
    const files = privateFileSystem();
    const api = engineAPI({ saveDownload: vi.fn(async (): Promise<BrowserSave | null> => ({ release: vi.fn() })) });
    const closed = new SFTPTransferManager(api);
    const id = await closed.addDownload({ alias: "edge", remotePath: "/remote.bin", kind: "file", totalBytes: 4 });
    await vi.waitFor(() => expect(closed.getSnapshot()[0]?.status).toBe("completed"));
    const reopened = new SFTPTransferManager(api);
    await reopened.reconcile();
    expect(files.has(`sshc-sftp-${id}.part`)).toBe(false);
  });

  it("checkpoints a download once its chunks add up, not after every chunk", async () => {
    const api = engineAPI();
    api.streamDownload.mockImplementation(async (_download, options) => {
      options.onRevision?.('"revision-batched"');
      for (const part of ["ab", "cd", "ef"]) await options.onChunk(new TextEncoder().encode(part), 6);
      return { bytes: 6, total: 6 };
    });
    const manager = new SFTPTransferManager(api);
    await manager.addDownload({ alias: "edge", remotePath: "/batched.bin", kind: "file", totalBytes: 6 });
    await vi.waitFor(() => expect(manager.getSnapshot()[0]?.status).toBe("completed"));
    // Three small chunks fit in one batch: the engine hears about them once, at the end.
    const offsets = api.checkpointDownload.mock.calls.map((call) => call[1]);
    expect(offsets).toEqual([6]);
    const parts = api.saveDownload.mock.calls[0]![2];
    await expect(new Blob(parts).text()).resolves.toBe("abcdef");
  });

  it("downloads a file again from the first byte after a transient disconnect", async () => {
    privateFileSystem();
    let calls = 0;
    const api = engineAPI();
    api.recoverySettings.autoReconnect = true;
    api.recoverySettings.maxReconnectAttempts = 3;
    api.streamDownload.mockImplementation(async (_download, options) => {
      options.onRevision?.('"revision-again"');
      calls += 1;
      if (calls === 1) {
        await options.onChunk(new TextEncoder().encode("abc"), null);
        throw new Error("sftp_connection_lost");
      }
      await options.onChunk(new TextEncoder().encode("abcdef"), null);
      return { bytes: 6, total: 6 };
    });
    const manager = new SFTPTransferManager(api);
    await manager.reconcile();
    const id = await manager.addDownload({ alias: "edge", remotePath: "/again.bin", kind: "file", totalBytes: 6 });
    await vi.waitFor(() => expect(manager.getSnapshot()[0]?.status).toBe("completed"));
    expect(api.streamDownload).toHaveBeenCalledTimes(2);
    // 切れた接続で受け取った分は捨て、2回目の答えにつなげない。
    const parts = api.saveDownload.mock.calls[0]![2];
    await expect(new Blob(parts).text()).resolves.toBe("abcdef");
    expect(api.checkpointDownload).toHaveBeenLastCalledWith(id, 6, '"revision-again"');
  });

  it("says the connection was lost when a download's answer breaks off and nothing reconnects it", async () => {
    const api = engineAPI();
    // ブラウザは、本文の途中で切れた答えを、code の無い TypeError で伝える。
    api.streamDownload.mockRejectedValue(new TypeError("network error"));
    const manager = new SFTPTransferManager(api);
    await manager.reconcile();
    await manager.addDownload({ alias: "edge", remotePath: "/broken-off.bin", kind: "file", totalBytes: 4 });
    await vi.waitFor(() => expect(manager.getSnapshot()[0]?.status).toBe("failed"));
    expect(manager.getSnapshot()[0]?.problem).toBe("sftp_connection_lost");
  });

  it("does not save a download whose answer ended before every byte arrived", async () => {
    const files = privateFileSystem();
    const api = engineAPI();
    // 答えは正常に終わったが、4バイトのうち2バイトしか届いていない。
    api.streamDownload.mockImplementation(async (_download, options) => {
      options.onRevision?.('"revision-short"');
      await options.onChunk(new TextEncoder().encode("da"), null);
      return { bytes: 2, total: null };
    });
    const manager = new SFTPTransferManager(api);
    await manager.reconcile();
    await manager.addDownload({ alias: "edge", remotePath: "/short.bin", kind: "file", totalBytes: 4 });
    await vi.waitFor(() => expect(manager.getSnapshot()[0]?.status).toBe("failed"));
    expect(api.saveDownload).not.toHaveBeenCalled();
    expect(manager.getSnapshot()[0]?.problem).toBe("sftp_connection_lost");
    expect(files.size).toBe(1);
  });

  it("does not save a short download whose size only the engine knows", async () => {
    const api = engineAPI();
    api.streamDownload.mockImplementation(async (_download, options) => {
      options.onRevision?.('"revision-short"');
      await options.onChunk(new TextEncoder().encode("da"), null);
      return { bytes: 2, total: null };
    });
    // 画面は、プレビューから始めたダウンロードの大きさを知らない。sshcエンジンは、送り始めるときに知る。
    const checkpoint = api.checkpointDownload.getMockImplementation()!;
    api.checkpointDownload.mockImplementation(async (...asked) => ({ ...await checkpoint(...asked), totalBytes: 4 }));
    const manager = new SFTPTransferManager(api);
    await manager.reconcile();
    await manager.addDownload({ alias: "edge", remotePath: "/short.bin", kind: "file", totalBytes: -1 });
    await vi.waitFor(() => expect(manager.getSnapshot()[0]?.status).toBe("failed"));
    expect(api.saveDownload).not.toHaveBeenCalled();
  });

  it("reports the last byte of a download of unknown size only once its answer has ended", async () => {
    const api = engineAPI();
    let answerEnded = false;
    api.streamDownload.mockImplementation(async (_download, options) => {
      options.onRevision?.('"revision-unknown-size"');
      await options.onChunk(new Uint8Array(minimumDownloadCheckpointBytes), null);
      answerEnded = true;
      return { bytes: minimumDownloadCheckpointBytes, total: null };
    });
    const checkpoint = api.checkpointDownload.getMockImplementation()!;
    api.checkpointDownload.mockImplementation(async (id, offset, revision) => {
      // sshcエンジンは、送った内容を確かめ終えるまで、最後までの報告を断る。
      if (offset >= minimumDownloadCheckpointBytes && !answerEnded) throw new Error("sftp_conflict");
      return { ...await checkpoint(id, offset, revision), totalBytes: minimumDownloadCheckpointBytes };
    });
    const manager = new SFTPTransferManager(api);
    await manager.reconcile();
    await manager.addDownload({ alias: "edge", remotePath: "/preview.bin", kind: "file", totalBytes: -1 });
    await vi.waitFor(() => expect(manager.getSnapshot()[0]?.status).toBe("completed"));
  });

  it("does not take the progress back to what the engine last heard while this page receives", async () => {
    const api = engineAPI();
    let finish = () => {};
    api.streamDownload.mockImplementation(async (_download, options) => {
      options.onRevision?.('"revision"');
      await options.onChunk(new TextEncoder().encode("dat"), null);
      await new Promise<void>((resolve) => { finish = resolve; });
      await options.onChunk(new TextEncoder().encode("a"), null);
      return { bytes: 4, total: null };
    });
    const manager = new SFTPTransferManager(api);
    await manager.reconcile();
    const id = await manager.addDownload({ alias: "edge", remotePath: "/steady.bin", kind: "file", totalBytes: 4 });
    await vi.waitFor(() => expect(manager.getSnapshot()[0]?.transferredBytes).toBe(3));

    // sshcエンジンへの報告はまとめて送るので、一覧の数は、受け取った数より遅れている。
    expect(api.jobs.get(id)?.transferredBytes).toBe(0);
    await manager.reconcile();
    expect(manager.getSnapshot()[0]?.transferredBytes).toBe(3);
    finish();
    await vi.waitFor(() => expect(manager.getSnapshot()[0]?.status).toBe("completed"));
  });

  it("says that a download is being saved from the last byte until the engine knows it is complete", async () => {
    const api = engineAPI();
    const report = api.checkpointDownload.getMockImplementation()!;
    let accept = () => {};
    api.checkpointDownload.mockImplementation(async (...position) => {
      await new Promise<void>((resolve) => { accept = resolve; });
      return report(...position);
    });
    const manager = new SFTPTransferManager(api);
    await manager.reconcile();
    await manager.addDownload({ alias: "edge", remotePath: "/saving.bin", kind: "file", totalBytes: 4 });
    await vi.waitFor(() => expect(manager.getSnapshot()[0]?.stage).toBe("saving"));
    await manager.reconcile();
    expect(manager.getSnapshot()[0]).toMatchObject({ stage: "saving", status: "running", transferredBytes: 4 });

    accept();
    await vi.waitFor(() => expect(manager.getSnapshot()[0]?.status).toBe("completed"));
    expect(manager.getSnapshot()[0]?.stage).toBeUndefined();
  });

  it("does not open the part file for writing again after the last byte, which would copy all of it once more", async () => {
    const openedForWriting: string[] = [];
    privateFileSystem(openedForWriting);
    const api = engineAPI();
    const manager = new SFTPTransferManager(api);
    await manager.reconcile();
    const id = await manager.addDownload({ alias: "edge", remotePath: "/once.bin", kind: "file", totalBytes: 4 });
    await vi.waitFor(() => expect(manager.getSnapshot()[0]?.status).toBe("completed"));
    expect(openedForWriting).toEqual([`sshc-sftp-${id}.part`]);
    await expect(new Blob(api.saveDownload.mock.calls[0]![2]).text()).resolves.toBe("data");
  });

  it("receives a download that ended short again from the first byte, and saves the whole file", async () => {
    privateFileSystem();
    let answers = 0;
    const api = engineAPI();
    api.recoverySettings.autoReconnect = true;
    api.recoverySettings.maxReconnectAttempts = 3;
    api.streamDownload.mockImplementation(async (_download, options) => {
      options.onRevision?.('"revision-short"');
      answers += 1;
      await options.onChunk(new TextEncoder().encode(answers === 1 ? "da" : "data"), null);
      return { bytes: answers === 1 ? 2 : 4, total: null };
    });
    const manager = new SFTPTransferManager(api);
    await manager.reconcile();
    await manager.addDownload({ alias: "edge", remotePath: "/short.bin", kind: "file", totalBytes: 4 });
    await vi.waitFor(() => expect(manager.getSnapshot()[0]?.status).toBe("completed"));
    expect(api.saveDownload).toHaveBeenCalledOnce();
    await expect(new Blob(api.saveDownload.mock.calls[0]![2]).text()).resolves.toBe("data");
  });

  describe("when more downloads are allowed at once than the browser can receive", () => {
    // 答えを持ったままにするダウンロード。finish で最後まで届ける。
    function heldDownloads(api: ReturnType<typeof engineAPI>) {
      const receiving = new Map<string, () => void>();
      api.streamDownload.mockImplementation(async (download, options) => {
        options.onRevision?.('"revision"');
        await new Promise<void>((resolve) => { receiving.set(download.remotePath, resolve); });
        receiving.delete(download.remotePath);
        await options.onChunk(new TextEncoder().encode("data"), 4);
        return { bytes: 4, total: 4 };
      });
      return receiving;
    }
    async function queueDownloads(manager: SFTPTransferManager, names: string[]) {
      await manager.reconcile();
      for (const name of names) await manager.addDownload({ alias: "edge", remotePath: name, kind: "file", totalBytes: 4 });
    }
    // 受け取っている接続は、ページ全体で数えるので、次のテストに残さない。
    async function finishAll(manager: SFTPTransferManager, receiving: Map<string, () => void>) {
      await vi.waitFor(() => {
        for (const finish of receiving.values()) finish();
        expect(manager.getSnapshot().every((job) => job.status === "completed")).toBe(true);
      });
    }
    const statusOf = (manager: SFTPTransferManager, path: string) => manager.getSnapshot().find((job) => job.remotePath === path)?.status;

    it("receives three at a time, leaves the others queued, and starts them as the first ones end", async () => {
      const api = engineAPI();
      api.recoverySettings.maxConcurrent = 8;
      const receiving = heldDownloads(api);
      const manager = new SFTPTransferManager(api);
      await queueDownloads(manager, ["/1", "/2", "/3", "/4", "/5"]);

      await vi.waitFor(() => expect([...receiving.keys()]).toEqual(["/1", "/2", "/3"]));
      expect(statusOf(manager, "/4")).toBe("queued");
      expect(statusOf(manager, "/5")).toBe("queued");

      receiving.get("/2")!();
      await vi.waitFor(() => expect([...receiving.keys()]).toEqual(["/1", "/3", "/4"]));
      expect(statusOf(manager, "/5")).toBe("queued");
      await finishAll(manager, receiving);
    });

    it("starts an upload queued behind the downloads that wait", async () => {
      const api = engineAPI();
      api.recoverySettings.maxConcurrent = 8;
      const receiving = heldDownloads(api);
      const manager = new SFTPTransferManager(api);
      await queueDownloads(manager, ["/1", "/2", "/3", "/4"]);
      await manager.addUploads([{ alias: "edge", remotePath: "/up.bin", localName: "up.bin", file: new File(["payload"], "up.bin") }]);

      await vi.waitFor(() => expect(statusOf(manager, "/up.bin")).toBe("completed"));
      expect(receiving.size).toBe(3);
      expect(statusOf(manager, "/4")).toBe("queued");
      await finishAll(manager, receiving);
    });

    it("counts the downloads of every engine together, and starts a waiting one of another engine", async () => {
      const connections = new DownloadConnections();
      const here = engineAPI({ downloadConnections: connections });
      const there = engineAPI({ downloadConnections: connections });
      const receivingHere = heldDownloads(here);
      const receivingThere = heldDownloads(there);
      const managerThere = new SFTPTransferManager(there);
      const managerHere = new SFTPTransferManager(here);
      await queueDownloads(managerHere, ["/1", "/2"]);
      await vi.waitFor(() => expect(receivingHere.size).toBe(2));
      await queueDownloads(managerThere, ["/a", "/b"]);
      await vi.waitFor(() => expect([...receivingThere.keys()]).toEqual(["/a"]));
      expect(statusOf(managerThere, "/b")).toBe("queued");

      receivingHere.get("/1")!();
      await vi.waitFor(() => expect([...receivingThere.keys()]).toEqual(["/a", "/b"]));
      await finishAll(managerHere, receivingHere);
      await finishAll(managerThere, receivingThere);
    });
  });

  describe("while a received download is being saved", () => {
    // 答えを、answer を呼ぶまで返さない要求に替える。
    function heldAnswer<Call extends (...args: never[]) => Promise<unknown>>(call: { getMockImplementation(): Call | undefined; mockImplementation(next: Call): unknown }, held: (...args: Parameters<Call>) => boolean = () => true) {
      const original = call.getMockImplementation()!;
      let answer = () => {};
      const answered = new Promise<void>((resolve) => { answer = resolve; });
      call.mockImplementation((async (...args: Parameters<Call>) => {
        const result = await original(...args);
        if (held(...args)) await answered;
        return result;
      }) as Call);
      return () => answer();
    }
    const download = { alias: "pelican", remotePath: "/srv/backup.iso", kind: "file" as const, totalBytes: 4 };
    const requested = (api: ReturnType<typeof engineAPI>) => api.updateTransfer.mock.calls.map(([, action]) => action);

    it("offers to cancel but not to pause while the engine checks the file, and does not save a cancelled one", async () => {
      const files = privateFileSystem();
      const api = engineAPI();
      const finishCheck = heldAnswer(api.checkpointDownload);
      const manager = new SFTPTransferManager(api);
      const id = await manager.addDownload(download);
      await vi.waitFor(() => expect(manager.getSnapshot()[0]?.stage).toBe("saving"));
      expect(manager.getSnapshot()[0]?.allowedActions).toEqual(["cancel"]);
      await manager.pauseAll();
      await manager.pause(id);
      expect(requested(api)).not.toContain("pause");

      await manager.cancel(id);
      finishCheck();
      await vi.waitFor(() => expect(manager.hasBrowserTransfers()).toBe(false));
      await manager.reconcile();
      expect(manager.getSnapshot()[0]?.status).toBe("cancelled");
      expect(api.saveDownload).not.toHaveBeenCalled();
      expect([...files.keys()]).toEqual([]);
    });

    it("does not save a file whose cancellation the engine answers only after the check", async () => {
      const api = engineAPI();
      const finishCheck = heldAnswer(api.checkpointDownload);
      const finishCancel = heldAnswer(api.updateTransfer, (_, action) => action === "cancel");
      const manager = new SFTPTransferManager(api);
      const id = await manager.addDownload(download);
      await vi.waitFor(() => expect(manager.getSnapshot()[0]?.stage).toBe("saving"));
      const cancelling = manager.cancel(id);
      finishCheck();
      await new Promise((resolve) => setTimeout(resolve, repeatedStartWatchMs));
      finishCancel();
      await cancelling;
      expect(manager.getSnapshot()[0]?.status).toBe("cancelled");
      expect(api.saveDownload).not.toHaveBeenCalled();
    });

    it("does not save a file whose cancellation did not arrive during the check, and cancels it once the engine answers", async () => {
      const api = engineAPI();
      const finishCheck = heldAnswer(api.checkpointDownload);
      const update = api.updateTransfer.getMockImplementation()!;
      let refuse = true;
      api.updateTransfer.mockImplementation(async (id, action, options) => {
        if (action === "cancel" && refuse) throw new ApiError("vault_locked", 409, null);
        return update(id, action, options);
      });
      const manager = new SFTPTransferManager(api);
      const id = await manager.addDownload(download);
      await vi.waitFor(() => expect(manager.getSnapshot()[0]?.stage).toBe("saving"));
      const cancelling = manager.cancel(id);
      finishCheck();
      await vi.waitFor(() => expect(manager.getSnapshot()[0]?.stage).toBe("waitingForEngine"));
      refuse = false;
      await manager.reconcile();
      await cancelling;
      expect(manager.getSnapshot()[0]?.status).toBe("cancelled");
      expect(api.saveDownload).not.toHaveBeenCalled();
    });

    it("offers neither once the file is handed over to be saved", async () => {
      const api = engineAPI();
      const finishSaving = heldAnswer(api.saveDownload);
      const manager = new SFTPTransferManager(api);
      const id = await manager.addDownload(download);
      await vi.waitFor(() => expect(api.saveDownload).toHaveBeenCalledOnce());
      await manager.reconcile();
      expect(manager.getSnapshot()[0]).toMatchObject({ status: "running", stage: "saving", allowedActions: [] });
      await manager.cancelAll();
      await manager.cancel(id);
      expect(requested(api)).not.toContain("cancel");

      finishSaving();
      await vi.waitFor(() => expect(manager.getSnapshot()[0]?.status).toBe("completed"));
      expect(manager.getSnapshot()[0]?.allowedActions).toEqual(["remove"]);
    });

    it("offers neither while a saved file waits for the engine to hear that it is complete", async () => {
      const api = engineAPI();
      const update = api.updateTransfer.getMockImplementation()!;
      let refuse = true;
      api.updateTransfer.mockImplementation(async (id, action, options) => {
        if (action === "complete" && refuse) throw new ApiError("vault_locked", 409, null);
        return update(id, action, options);
      });
      const manager = new SFTPTransferManager(api);
      await manager.addDownload(download);
      await vi.waitFor(() => expect(manager.getSnapshot()[0]?.stage).toBe("waitingForEngine"));
      expect(manager.getSnapshot()[0]?.allowedActions).toEqual([]);
      refuse = false;
      await manager.reconcile();
      await vi.waitFor(() => expect(manager.getSnapshot()[0]?.status).toBe("completed"));
    });

    it("can be cancelled again when saving fails and the download waits to be told to the engine", async () => {
      const api = engineAPI();
      const update = api.updateTransfer.getMockImplementation()!;
      api.saveDownload.mockRejectedValue(new Error("sftp_download_storage_unsupported"));
      api.updateTransfer.mockImplementation(async (id, action, options) => {
        if (action === "fail") throw new ApiError("vault_locked", 409, null);
        return update(id, action, options);
      });
      const manager = new SFTPTransferManager(api);
      const id = await manager.addDownload(download);
      await vi.waitFor(() => expect(manager.getSnapshot()[0]?.stage).toBe("waitingForEngine"));
      expect(manager.getSnapshot()[0]?.allowedActions).toEqual(["pause", "cancel"]);
      await manager.cancel(id);
      expect(manager.getSnapshot()[0]?.status).toBe("cancelled");
    });
  });

  describe("while the engine cannot be told what happened to a transfer", () => {
    // refusing の理由を入れているあいだ、sshcエンジンへの要求をすべて断る。
    function interruptibleEngine() {
      const api = engineAPI();
      const connection: { refusing: (() => Error) | null } = { refusing: null };
      const refusable = <Call extends (...args: never[]) => Promise<unknown>>(call: { getMockImplementation(): Call | undefined; mockImplementation(next: Call): unknown }) => {
        const answer = call.getMockImplementation()!;
        call.mockImplementation((async (...args: Parameters<Call>) => {
          if (connection.refusing !== null) throw connection.refusing();
          return answer(...args);
        }) as Call);
      };
      refusable(api.listTransfers);
      refusable(api.updateTransfer);
      refusable(api.checkpointDownload);
      refusable(api.startUpload);
      refusable(api.appendUpload);
      refusable(api.completeUpload);
      refusable(api.cancelUpload);
      return { api, connection };
    }
    const remoteUnreachable = () => new ApiError("remote_engine_unreachable", 502, null);
    const vaultLocked = () => new ApiError("vault_locked", 409, null);
    // 最初の1回だけ、途中まで届いたところで interrupt を呼び、そこで切れるダウンロード。
    function interruptedDownload(api: ReturnType<typeof engineAPI>, interrupt: () => void) {
      api.streamDownload.mockImplementation(async (_download, options) => {
        options.onRevision?.('"revision"');
        if (api.streamDownload.mock.calls.length === 1) {
          await options.onChunk(new TextEncoder().encode("da"), 4);
          interrupt();
          throw new TypeError("network error");
        }
        await options.onChunk(new TextEncoder().encode("data"), 4);
        return { bytes: 4, total: 4 };
      });
    }
    // 押した一時停止かキャンセルを、sshcエンジンが断り終えるまで待つ。
    async function stopRefused(api: ReturnType<typeof engineAPI>) {
      const actions = api.updateTransfer.mock.calls.map(([, action]) => action);
      const asked = Math.max(actions.lastIndexOf("pause"), actions.lastIndexOf("cancel"));
      await expect(api.updateTransfer.mock.results[asked]!.value).rejects.toThrow();
    }
    const download = { alias: "edge", remotePath: "/large.bin", kind: "file" as const, totalBytes: 4 };
    const upload = () => [{ alias: "edge", remotePath: "/up.bin", localName: "up.bin", file: new File(["payload"], "up.bin") }];

    it("waits, and fails a download with the lost connection once the engine answers", async () => {
      const { api, connection } = interruptibleEngine();
      interruptedDownload(api, () => { connection.refusing = remoteUnreachable; });
      const manager = new SFTPTransferManager(api);
      await manager.reconcile();
      const id = await manager.addDownload(download);
      await vi.waitFor(() => expect(manager.getSnapshot()[0]?.stage).toBe("waitingForEngine"));
      expect(api.jobs.get(id)?.status).toBe("running");
      expect(queuesToFollow(new SFTPTransferManager(engineAPI()), [manager])).toContain(manager);
      await expect(manager.reconcile()).rejects.toThrow();
      expect(manager.getSnapshot()[0]?.stage).toBe("waitingForEngine");

      connection.refusing = null;
      await manager.reconcile();
      await vi.waitFor(() => expect(manager.getSnapshot()[0]?.status).toBe("failed"));
      expect(manager.getSnapshot()[0]).toMatchObject({ problem: "sftp_connection_lost" });
      expect(manager.getSnapshot()[0]?.stage).toBeUndefined();
      expect(manager.getNoticeSnapshot()).toMatchObject([{ jobId: id, status: "failed" }]);
    });

    it("receives the download again once the engine answers, when lost connections are resumed", async () => {
      const { api, connection } = interruptibleEngine();
      api.recoverySettings.autoReconnect = true;
      api.recoverySettings.maxReconnectAttempts = 1;
      interruptedDownload(api, () => { connection.refusing = remoteUnreachable; });
      const manager = new SFTPTransferManager(api);
      await manager.reconcile();
      await manager.addDownload(download);
      await vi.waitFor(() => expect(manager.getSnapshot()[0]?.stage).toBe("waitingForEngine"));
      expect(api.saveDownload).not.toHaveBeenCalled();

      connection.refusing = null;
      await manager.reconcile();
      await vi.waitFor(() => expect(manager.getSnapshot()[0]?.status).toBe("completed"));
      expect(manager.getSnapshot()[0]?.reconnectAttempt).toBe(1);
      await expect(new Blob(api.saveDownload.mock.calls[0]![2]).text()).resolves.toBe("data");
    });

    it("sends the upload on once the engine answers, when lost connections are resumed", async () => {
      const { api, connection } = interruptibleEngine();
      api.recoverySettings.autoReconnect = true;
      api.recoverySettings.maxReconnectAttempts = 1;
      const append = api.appendUpload.getMockImplementation()!;
      api.appendUpload.mockImplementationOnce(async () => { connection.refusing = remoteUnreachable; throw remoteUnreachable(); });
      api.appendUpload.mockImplementation(append);
      const manager = new SFTPTransferManager(api);
      await manager.reconcile();
      await manager.addUploads(upload());
      await vi.waitFor(() => expect(manager.getSnapshot()[0]?.stage).toBe("waitingForEngine"));

      connection.refusing = null;
      await manager.reconcile();
      await vi.waitFor(() => expect(manager.getSnapshot()[0]?.status).toBe("completed"));
    });

    it("starts a transfer stopped by the Vault lock again after the unlock, whatever the setting for lost connections", async () => {
      const { api, connection } = interruptibleEngine();
      interruptedDownload(api, () => { connection.refusing = vaultLocked; });
      const manager = new SFTPTransferManager(api);
      await manager.reconcile();
      await manager.addDownload(download);
      await vi.waitFor(() => expect(manager.getSnapshot()[0]?.stage).toBe("waitingForEngine"));

      connection.refusing = null;
      await manager.reconcile();
      await vi.waitFor(() => expect(manager.getSnapshot()[0]?.status).toBe("completed"));
      expect(manager.getNoticeSnapshot()).toMatchObject([{ status: "completed" }]);
      await expect(new Blob(api.saveDownload.mock.calls[0]![2]).text()).resolves.toBe("data");
    });

    it("starts a transfer again after an unlock so late that the engine has given it up", async () => {
      const { api, connection } = interruptibleEngine();
      interruptedDownload(api, () => { connection.refusing = vaultLocked; });
      const manager = new SFTPTransferManager(api);
      await manager.reconcile();
      const id = await manager.addDownload(download);
      await vi.waitFor(() => expect(manager.getSnapshot()[0]?.stage).toBe("waitingForEngine"));

      api.jobs.set(id, { ...api.jobs.get(id)!, status: "failed", problem: "transfer_interrupted", allowedActions: ["retry", "cancel", "remove"] });
      connection.refusing = null;
      await manager.reconcile();
      await vi.waitFor(() => expect(manager.getSnapshot()[0]?.status).toBe("completed"));
      expect(manager.getNoticeSnapshot()).toMatchObject([{ status: "completed" }]);
    });

    it("asks a locked engine to start a queued transfer once, not over and over", async () => {
      const { api, connection } = interruptibleEngine();
      const manager = new SFTPTransferManager(api);
      await manager.reconcile();
      connection.refusing = vaultLocked;
      await manager.addDownload(download);
      await new Promise((resolve) => setTimeout(resolve, repeatedStartWatchMs));
      expect(api.updateTransfer.mock.calls.map(([, action]) => action)).toEqual(["start"]);

      connection.refusing = null;
      await manager.reconcile();
      await vi.waitFor(() => expect(manager.getSnapshot()[0]?.status).toBe("completed"));
    });

    it("pauses the transfer once the engine answers, when the pause itself did not arrive", async () => {
      const { api, connection } = interruptibleEngine();
      api.streamDownload.mockImplementation((_download, options) => new Promise((_, reject) => {
        options.onRevision?.('"revision"');
        options.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
      }));
      const manager = new SFTPTransferManager(api);
      await manager.reconcile();
      const id = await manager.addDownload(download);
      await vi.waitFor(() => expect(api.streamDownload).toHaveBeenCalledOnce());
      connection.refusing = remoteUnreachable;
      const pausing = manager.pause(id);
      await vi.waitFor(() => expect(manager.getSnapshot()[0]?.stage).toBe("waitingForEngine"));

      connection.refusing = null;
      await manager.reconcile();
      await pausing;
      expect(manager.getSnapshot()[0]?.status).toBe("paused");
      expect(api.streamDownload).toHaveBeenCalledOnce();
    });

    it("keeps a transfer paused while waiting for the engine from running again once the engine answers", async () => {
      const { api, connection } = interruptibleEngine();
      api.recoverySettings.autoReconnect = true;
      api.recoverySettings.maxReconnectAttempts = 1;
      interruptedDownload(api, () => { connection.refusing = remoteUnreachable; });
      const manager = new SFTPTransferManager(api);
      await manager.reconcile();
      const id = await manager.addDownload(download);
      await vi.waitFor(() => expect(manager.getSnapshot()[0]?.stage).toBe("waitingForEngine"));
      const pausing = manager.pause(id);
      await stopRefused(api);

      connection.refusing = null;
      await manager.reconcile();
      await pausing;
      expect(manager.getSnapshot()[0]?.status).toBe("paused");
      expect(api.streamDownload).toHaveBeenCalledOnce();
    });

    it.each([
      { away: "the Vault is locked", refusal: vaultLocked },
      { away: "the line is cut", refusal: remoteUnreachable },
    ])("keeps a queued transfer paused while $away from starting once the engine answers", async ({ refusal }) => {
      const { api, connection } = interruptibleEngine();
      const manager = new SFTPTransferManager(api);
      await manager.reconcile();
      connection.refusing = refusal;
      const id = await manager.addDownload(download);
      await vi.waitFor(() => expect(manager.getSnapshot()[0]).toMatchObject({ status: "queued", stage: "waitingForEngine" }));
      const pausing = manager.pause(id);
      await stopRefused(api);

      connection.refusing = null;
      await manager.reconcile();
      await pausing;
      expect(manager.getSnapshot()[0]?.status).toBe("paused");
      expect(api.streamDownload).not.toHaveBeenCalled();
    });

    it("cancels the download once the engine answers, when the cancellation itself did not arrive", async () => {
      const { api, connection } = interruptibleEngine();
      api.recoverySettings.autoReconnect = true;
      api.recoverySettings.maxReconnectAttempts = 1;
      interruptedDownload(api, () => { connection.refusing = remoteUnreachable; });
      const manager = new SFTPTransferManager(api);
      await manager.reconcile();
      const id = await manager.addDownload(download);
      await vi.waitFor(() => expect(manager.getSnapshot()[0]?.stage).toBe("waitingForEngine"));
      const cancelling = manager.cancel(id);
      await stopRefused(api);

      connection.refusing = null;
      await manager.reconcile();
      await cancelling;
      expect(manager.getSnapshot()[0]?.status).toBe("cancelled");
      expect(api.updateTransfer.mock.calls.map(([, action]) => action)).not.toContain("pause");
      expect(api.streamDownload).toHaveBeenCalledOnce();
    });

    it("cancels the upload, and with it the part already sent, once the engine answers", async () => {
      const { api, connection } = interruptibleEngine();
      api.appendUpload.mockImplementationOnce(async () => { connection.refusing = remoteUnreachable; throw remoteUnreachable(); });
      const manager = new SFTPTransferManager(api);
      await manager.reconcile();
      await manager.addUploads(upload());
      await vi.waitFor(() => expect(manager.getSnapshot()[0]?.stage).toBe("waitingForEngine"));
      const { id } = manager.getSnapshot()[0]!;
      const cancelling = manager.cancel(id);
      await vi.waitFor(() => expect(api.cancelUpload).toHaveBeenCalled());

      connection.refusing = null;
      await manager.reconcile();
      await cancelling;
      expect(manager.getSnapshot()[0]?.status).toBe("cancelled");
      expect(manager.hasUploadSource(id)).toBe(false);
      expect(api.updateTransfer.mock.calls.map(([, action]) => action)).not.toContain("pause");
    });

    it("cancels a queued transfer the engine could not be asked to start", async () => {
      const { api, connection } = interruptibleEngine();
      const manager = new SFTPTransferManager(api);
      await manager.reconcile();
      connection.refusing = vaultLocked;
      const id = await manager.addDownload(download);
      await vi.waitFor(() => expect(manager.getSnapshot()[0]).toMatchObject({ status: "queued", stage: "waitingForEngine" }));
      const cancelling = manager.cancel(id);
      await stopRefused(api);

      connection.refusing = null;
      await manager.reconcile();
      await cancelling;
      expect(manager.getSnapshot()[0]?.status).toBe("cancelled");
      expect(api.streamDownload).not.toHaveBeenCalled();
    });

    it("cancels a transfer the engine has given up while the cancellation could not arrive", async () => {
      const { api, connection } = interruptibleEngine();
      interruptedDownload(api, () => { connection.refusing = vaultLocked; });
      const manager = new SFTPTransferManager(api);
      await manager.reconcile();
      const id = await manager.addDownload(download);
      await vi.waitFor(() => expect(manager.getSnapshot()[0]?.stage).toBe("waitingForEngine"));
      const cancelling = manager.cancel(id);
      await stopRefused(api);

      api.jobs.set(id, { ...api.jobs.get(id)!, status: "failed", problem: "transfer_interrupted", allowedActions: ["retry", "cancel", "remove"] });
      connection.refusing = null;
      await manager.reconcile();
      await cancelling;
      expect(manager.getSnapshot()[0]?.status).toBe("cancelled");
    });

    it("cancels every waiting transfer once the engine answers, even when a pause of all of them follows", async () => {
      const { api, connection } = interruptibleEngine();
      api.streamDownload.mockImplementation(async () => { connection.refusing = remoteUnreachable; throw new TypeError("network error"); });
      const manager = new SFTPTransferManager(api);
      await manager.reconcile();
      for (const path of ["/1", "/2"]) await manager.addDownload({ ...download, remotePath: path });
      await vi.waitFor(() => expect(manager.getSnapshot().map((job) => job.stage)).toEqual(["waitingForEngine", "waitingForEngine"]));
      const cancelling = manager.cancelAll();
      await vi.waitFor(() => expect(api.updateTransfer.mock.calls.filter(([, action]) => action === "cancel")).toHaveLength(2));
      const pausing = manager.pauseAll();

      connection.refusing = null;
      await manager.reconcile();
      await Promise.all([cancelling, pausing]);
      expect(manager.getSnapshot().map((job) => job.status)).toEqual(["cancelled", "cancelled"]);
    });

    it("cancels a transfer whose cancellation did not arrive while an earlier pause still waited for its answer", async () => {
      const { api, connection } = interruptibleEngine();
      api.streamDownload.mockImplementation((_download, options) => new Promise((_, reject) => {
        options.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
      }));
      const manager = new SFTPTransferManager(api);
      await manager.reconcile();
      const id = await manager.addDownload(download);
      await vi.waitFor(() => expect(api.streamDownload).toHaveBeenCalledOnce());
      const answer = api.updateTransfer.getMockImplementation()!;
      let pauseAnswerArrives = () => {};
      const pauseAnswer = new Promise<void>((resolve) => { pauseAnswerArrives = resolve; });
      api.updateTransfer.mockImplementationOnce(async (...request) => {
        const paused = await answer(...request);
        await pauseAnswer;
        return paused;
      });
      const pausing = manager.pause(id);
      connection.refusing = remoteUnreachable;
      const cancelling = manager.cancel(id);
      await stopRefused(api);

      connection.refusing = null;
      pauseAnswerArrives();
      await pausing;
      await manager.reconcile();
      await cancelling;
      expect(manager.getSnapshot()[0]?.status).toBe("cancelled");
    });

    it("does not send an upload whose cancellation did not arrive while the engine was starting it", async () => {
      const { api, connection } = interruptibleEngine();
      const startUpload = api.startUpload.getMockImplementation()!;
      api.startUpload.mockImplementation(async (start) => { start.signal?.throwIfAborted(); return startUpload(start); });
      const manager = new SFTPTransferManager(api);
      await manager.reconcile();
      const answer = api.updateTransfer.getMockImplementation()!;
      let startAnswerArrives = () => {};
      const startAnswer = new Promise<void>((resolve) => { startAnswerArrives = resolve; });
      api.updateTransfer.mockImplementationOnce(async (...request) => {
        const started = await answer(...request);
        await startAnswer;
        return started;
      });
      await manager.addUploads(upload());
      await vi.waitFor(() => expect(api.updateTransfer).toHaveBeenCalledOnce());
      const { id } = manager.getSnapshot()[0]!;
      connection.refusing = remoteUnreachable;
      const cancelling = manager.cancel(id);
      await expect(api.cancelUpload.mock.results[0]!.value).rejects.toThrow("remote_engine_unreachable");

      connection.refusing = null;
      startAnswerArrives();
      await cancelling;
      expect(manager.getSnapshot()[0]?.status).toBe("cancelled");
      expect(api.appendUpload).not.toHaveBeenCalled();
    });

    it("does not send the rest of an upload whose cancellation did not arrive between two of its parts", async () => {
      const { api, connection } = interruptibleEngine();
      const manager = new SFTPTransferManager(api);
      await manager.reconcile();
      const cancellation: { asked: Promise<void> | null } = { asked: null };
      const parts = [new Uint8Array(uploadChunkBytes), new Uint8Array(1)];
      api.appendUpload.mockImplementation(async ({ id, remotePath: path, offset, total, chunk, signal }) => {
        signal?.throwIfAborted();
        // 1つ目の部分の答えが届いたのと同時に、キャンセルを押した。
        connection.refusing = remoteUnreachable;
        cancellation.asked = manager.cancel(id);
        await expect(api.cancelUpload.mock.results[0]!.value).rejects.toThrow("remote_engine_unreachable");
        connection.refusing = null;
        return { id, path, offset: offset + chunk.size, size: total, expectedRevision: "", completedRanges: [], parallelism: 1, chunkBytes: 32 << 20 };
      });
      await manager.addUploads([{ alias: "edge", remotePath: "/up.bin", localName: "up.bin", file: new File(parts, "up.bin") }]);
      await vi.waitFor(() => expect(cancellation.asked).not.toBeNull());
      await cancellation.asked;
      expect(manager.getSnapshot()[0]?.status).toBe("cancelled");
      expect(api.completeUpload).not.toHaveBeenCalled();
    });

    it("stops the part that an upload began sending before it was known that the cancellation did not arrive", async () => {
      const { api } = interruptibleEngine();
      const manager = new SFTPTransferManager(api);
      await manager.reconcile();
      let refuse = () => {};
      const refusal = new Promise<never>((_, reject) => { refuse = () => reject(remoteUnreachable()); });
      api.cancelUpload.mockImplementationOnce(() => refusal);
      const cancellation: { asked: Promise<void> | null } = { asked: null };
      api.appendUpload.mockImplementation(async ({ id, remotePath: path, offset, total, chunk, signal }) => {
        if (offset > 0) {
          const stopped = new Promise<never>((_, reject) => { signal?.addEventListener("abort", () => reject(signal.reason as Error)); });
          refuse();
          return stopped;
        }
        cancellation.asked = manager.cancel(id);
        return { id, path, offset: chunk.size, size: total, expectedRevision: "", completedRanges: [], parallelism: 1, chunkBytes: 32 << 20 };
      });
      const parts = [new Uint8Array(uploadChunkBytes), new Uint8Array(1)];
      await manager.addUploads([{ alias: "edge", remotePath: "/up.bin", localName: "up.bin", file: new File(parts, "up.bin") }]);
      await vi.waitFor(() => expect(cancellation.asked).not.toBeNull());
      await cancellation.asked;
      expect(manager.getSnapshot()[0]?.status).toBe("cancelled");
      expect(api.completeUpload).not.toHaveBeenCalled();
    });

    it("says the cancellation did not go through when the remote session is removed before the engine answers", async () => {
      const { api, connection } = interruptibleEngine();
      interruptedDownload(api, () => { connection.refusing = remoteUnreachable; });
      const manager = new SFTPTransferManager(api);
      await manager.reconcile();
      const id = await manager.addDownload(download);
      await vi.waitFor(() => expect(manager.getSnapshot()[0]?.stage).toBe("waitingForEngine"));
      const cancelling = expect(manager.cancel(id)).rejects.toThrow("remote_engine_not_added");
      await stopRefused(api);

      connection.refusing = () => new ApiError("remote_engine_not_added", 404, null);
      await expect(manager.reconcile()).rejects.toThrow("remote_engine_not_added");
      await cancelling;
    });

    it("cancels a download that was still waiting for a connection of the browser", async () => {
      const connections = new DownloadConnections();
      const { api, connection } = interruptibleEngine();
      api.downloadConnections = connections;
      const notReady = connections.reserve.bind(connections);
      connections.reserve = () => {
        const reserved = notReady();
        return reserved && { ...reserved, ready: (signal) => new Promise((_, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason as Error));
        }) };
      };
      const manager = new SFTPTransferManager(api);
      await manager.reconcile();
      const id = await manager.addDownload(download);
      connection.refusing = remoteUnreachable;
      const cancelling = manager.cancel(id);
      await vi.waitFor(() => expect(manager.getSnapshot()[0]?.stage).toBe("waitingForEngine"));

      connection.refusing = null;
      await manager.reconcile();
      await cancelling;
      expect(manager.getSnapshot()[0]?.status).toBe("cancelled");
    });

    it("runs a transfer paused and resumed again before the engine's list is read", async () => {
      const { api, connection } = interruptibleEngine();
      interruptedDownload(api, () => { connection.refusing = remoteUnreachable; });
      const manager = new SFTPTransferManager(api);
      await manager.reconcile();
      const id = await manager.addDownload(download);
      await vi.waitFor(() => expect(manager.getSnapshot()[0]?.stage).toBe("waitingForEngine"));

      connection.refusing = null;
      await manager.pause(id);
      await manager.resume(id);
      await manager.reconcile();
      await vi.waitFor(() => expect(manager.getSnapshot()[0]?.status).toBe("completed"));
    });

    it("gives up its transfers when the remote session is removed, and goes on with the waiting ones once it is added again", async () => {
      const { api, connection } = interruptibleEngine();
      api.recoverySettings.maxConcurrent = 1;
      const append = api.appendUpload.getMockImplementation()!;
      api.appendUpload.mockImplementationOnce(async () => { connection.refusing = remoteUnreachable; throw remoteUnreachable(); });
      api.appendUpload.mockImplementation(append);
      const manager = new SFTPTransferManager(api);
      await manager.reconcile();
      await manager.addUploads([...upload(), { ...upload()[0]!, remotePath: "/next.bin" }]);
      await vi.waitFor(() => expect(manager.getSnapshot()[0]?.stage).toBe("waitingForEngine"));

      connection.refusing = () => new ApiError("remote_engine_not_added", 404, null);
      await expect(manager.reconcile()).rejects.toThrow("remote_engine_not_added");
      await vi.waitFor(() => expect(manager.getSnapshot()[0]?.stage).toBeUndefined());
      expect(queuesToFollow(new SFTPTransferManager(engineAPI()), [manager])).not.toContain(manager);
      const asked = api.updateTransfer.mock.calls.length;
      await new Promise((resolve) => setTimeout(resolve, repeatedStartWatchMs));
      expect(api.updateTransfer).toHaveBeenCalledTimes(asked);

      connection.refusing = null;
      await manager.reconcile();
      await vi.waitFor(() => expect(manager.getSnapshot()[1]?.status).toBe("completed"));
    });

    it("tells the engine later that a saved download is complete, without saving it again", async () => {
      const { api, connection } = interruptibleEngine();
      api.saveDownload.mockImplementation(async () => { connection.refusing = vaultLocked; return null; });
      const manager = new SFTPTransferManager(api);
      await manager.reconcile();
      await manager.addDownload(download);
      await vi.waitFor(() => expect(manager.getSnapshot()[0]?.stage).toBe("waitingForEngine"));

      connection.refusing = null;
      await manager.reconcile();
      await vi.waitFor(() => expect(manager.getSnapshot()[0]?.status).toBe("completed"));
      expect(api.saveDownload).toHaveBeenCalledOnce();
      expect(api.streamDownload).toHaveBeenCalledOnce();
    });

    it("does not send an upload again when the answer to its publication is lost behind a remote session", async () => {
      const { api, connection } = interruptibleEngine();
      api.recoverySettings.autoReconnect = true;
      api.recoverySettings.maxReconnectAttempts = 2;
      const publish = api.completeUpload.getMockImplementation()!;
      api.completeUpload.mockImplementation(async (completion) => {
        await publish(completion);
        connection.refusing = remoteUnreachable;
        throw remoteUnreachable();
      });
      const manager = new SFTPTransferManager(api);
      await manager.reconcile();
      await manager.addUploads(upload());
      await vi.waitFor(() => expect(manager.getSnapshot()[0]?.stage).toBe("waitingForEngine"));

      connection.refusing = null;
      await manager.reconcile();
      await vi.waitFor(() => expect(manager.getSnapshot()[0]?.status).toBe("completed"));
      await vi.waitFor(() => expect(manager.getNoticeSnapshot()).toMatchObject([{ status: "completed" }]));
      expect(api.completeUpload).toHaveBeenCalledOnce();
      expect(api.appendUpload).toHaveBeenCalledOnce();
    });

    it("leaves its connections to the downloads of the engines that answer", async () => {
      const connections = new DownloadConnections();
      const { api: silent, connection } = interruptibleEngine();
      silent.downloadConnections = connections;
      silent.recoverySettings.maxConcurrent = 3;
      silent.streamDownload.mockImplementation(async () => { connection.refusing = remoteUnreachable; throw new TypeError("network error"); });
      const waiting = new SFTPTransferManager(silent);
      await waiting.reconcile();
      for (const path of ["/1", "/2", "/3"]) await waiting.addDownload({ ...download, remotePath: path });
      await vi.waitFor(() => expect(waiting.getSnapshot().map((job) => job.stage)).toEqual(["waitingForEngine", "waitingForEngine", "waitingForEngine"]));

      const here = new SFTPTransferManager(engineAPI({ downloadConnections: connections }));
      await here.reconcile();
      await here.addDownload(download);
      await vi.waitFor(() => expect(here.getSnapshot()[0]?.status).toBe("completed"));
    });
  });

  it("stops browser upload recovery at the engine attempt budget", async () => {
    const api = engineAPI();
    api.recoverySettings.autoReconnect = true;
    api.recoverySettings.maxReconnectAttempts = 2;
    api.appendUpload.mockRejectedValue(new Error("sftp_connection_lost"));
    const manager = new SFTPTransferManager(api);
    await manager.reconcile();
    await manager.addUploads([{ alias: "edge", remotePath: "/bounded.bin", localName: "bounded.bin", file: new File(["payload"], "bounded.bin") }]);
    await vi.waitFor(() => expect(manager.getSnapshot()[0]?.status).toBe("failed"));
    expect(api.appendUpload).toHaveBeenCalledTimes(3);
    expect(manager.getSnapshot()[0]?.reconnectAttempt).toBe(2);
  });

  it("does not replay a browser save whose completion is uncertain", async () => {
    const api = engineAPI();
    api.recoverySettings.autoReconnect = true;
    api.recoverySettings.maxReconnectAttempts = 2;
    api.saveDownload.mockRejectedValue(new TypeError("save acknowledgement lost"));
    const manager = new SFTPTransferManager(api);
    await manager.reconcile();
    await manager.addDownload({ alias: "edge", remotePath: "/save-once.bin", kind: "file", totalBytes: 4 });
    await vi.waitFor(() => expect(manager.getSnapshot()[0]?.status).toBe("failed"));
    expect(api.saveDownload).toHaveBeenCalledOnce();
    expect(manager.getSnapshot()[0]?.allowedActions).toEqual(["cancel"]);
    expect(api.streamDownload).toHaveBeenCalledOnce();
    expect(api.updateTransfer.mock.calls.some(([, action]) => action === "reconnect")).toBe(false);
  });

  it("does not replay an upload publication whose acknowledgement is lost", async () => {
    const api = engineAPI();
    api.recoverySettings.autoReconnect = true;
    api.recoverySettings.maxReconnectAttempts = 2;
    api.completeUpload.mockRejectedValue(new TypeError("publication acknowledgement lost"));
    const manager = new SFTPTransferManager(api);
    await manager.reconcile();
    await manager.addUploads([{ alias: "edge", remotePath: "/publish-once.bin", localName: "publish-once.bin", file: new File(["payload"], "publish-once.bin") }]);
    await vi.waitFor(() => expect(manager.getSnapshot()[0]?.status).toBe("failed"));
    expect(api.completeUpload).toHaveBeenCalledOnce();
    expect(manager.getSnapshot()[0]?.allowedActions).toEqual(["cancel"]);
    expect(api.updateTransfer.mock.calls.some(([, action]) => action === "reconnect")).toBe(false);
  });

  it("checkpoints a download by volume and at the end instead of after every chunk", async () => {
    const api = engineAPI();
    const chunkCount = 64;
    api.streamDownload.mockImplementation(async (_download, options) => {
      options.onRevision?.('"revision-many"');
      for (let index = 0; index < chunkCount; index += 1) {
        await options.onChunk(new Uint8Array(1024), chunkCount * 1024);
      }
      return { bytes: chunkCount * 1024, total: chunkCount * 1024 };
    });
    const manager = new SFTPTransferManager(api);
    await manager.addDownload({ alias: "edge", remotePath: "/many.bin", kind: "file", totalBytes: chunkCount * 1024 });
    await vi.waitFor(() => expect(manager.getSnapshot()[0]?.status).toBe("completed"));
    // Sixty-four small chunks arrive within the checkpoint interval, so the
    // engine hears about the position once at the end (plus the final
    // acknowledgement before saving), not sixty-four times.
    expect(api.checkpointDownload.mock.calls.length).toBeLessThanOrEqual(2);
    const parts = api.saveDownload.mock.calls[0]![2];
    expect(new Blob(parts).size).toBe(chunkCount * 1024);
  });

  it("retries only failed uploads in an engine-owned folder batch", async () => {
    let failBad = true;
    const api = engineAPI();
    api.startUpload.mockImplementation(async ({ id, remotePath: path, size }) => {
      if (path.endsWith("bad.txt") && failBad) throw new Error("sftp_connection_lost");
      return { id, path, offset: 0, size, expectedRevision: "absent", completedRanges: [], parallelism: 1, chunkBytes: 32 << 20 };
    });
    const manager = new SFTPTransferManager(api);
    await manager.addUploads([
      { alias: "edge", remotePath: "/project/good.txt", localName: "project/good.txt", file: new File(["good"], "good.txt") },
      { alias: "edge", remotePath: "/project/bad.txt", localName: "project/bad.txt", file: new File(["bad"], "bad.txt") },
    ], { id: "batch_project1", name: "project", kind: "folder" });
    await vi.waitFor(() => expect(manager.getSnapshot().map((job) => job.status).sort()).toEqual(["completed", "failed"]));
    const goodCalls = () => api.startUpload.mock.calls.filter((call) => call[0].remotePath.endsWith("good.txt")).length;
    expect(goodCalls()).toBe(1);
    failBad = false;
    await manager.retryFailed("batch_project1");
    await vi.waitFor(() => expect(manager.getSnapshot().every((job) => job.status === "completed")).toBe(true));
    expect(goodCalls()).toBe(1);
    expect(manager.getSnapshot().find((job) => job.name.endsWith("bad.txt"))?.attempt).toBe(2);
  });

  it("uses the engine concurrency limit for uploads and downloads together", async () => {
    const releases: Array<() => void> = [];
    const api = engineAPI();
    api.appendUpload.mockImplementation(async ({ id, remotePath: path, total }) => {
      await new Promise<void>((resolve) => releases.push(resolve));
      return { id, path, offset: total, size: total, expectedRevision: "", completedRanges: [], parallelism: 1, chunkBytes: 32 << 20 };
    });
    api.streamDownload.mockImplementation(async (_download, options) => {
      options.onRevision?.('"revision-limit"');
      await new Promise<void>((resolve) => releases.push(resolve));
      await options.onChunk(new Uint8Array(4), 4);
      return { bytes: 4, total: 4 };
    });
    const manager = new SFTPTransferManager(api);
    await manager.reconcile();
    await manager.addDownload({ alias: "edge", remotePath: "/download.bin", kind: "file", totalBytes: 4 });
    await manager.addUploads([1, 2].map((number) => ({
      alias: "edge", remotePath: `/file-${number}.bin`, localName: `file-${number}.bin`,
      file: new File([String(number)], `file-${number}.bin`),
    })), { id: "batch_limit001", name: "two files", kind: "folder" });
    await vi.waitFor(() => expect(manager.getSnapshot().filter((job) => job.status === "running")).toHaveLength(2));
    expect(manager.getSnapshot().filter((job) => job.status === "queued")).toHaveLength(1);
    while (releases.length > 0) releases.shift()?.();
    await vi.waitFor(() => expect(releases.length).toBeGreaterThan(0));
    while (releases.length > 0) releases.shift()?.();
    await vi.waitFor(() => expect(manager.getSnapshot().every((job) => job.status === "completed")).toBe(true));
  });

  it("lets an engine-side copy that met an existing target be overwritten", async () => {
    const api = engineAPI();
    const manager = new SFTPTransferManager(api, 0);
    const [id] = await manager.addRemoteTransfers([{
      sourceAlias: "edge", sourcePath: "/srv/report.txt", targetAlias: "nas", targetPath: "/backup/report.txt",
      name: "report.txt", kind: "file", totalBytes: 12,
    }], "copy");
    // The engine stopped the copy because the target exists.
    const stopped = await api.updateTransfer(id!, "needs_overwrite");
    expect(stopped.status).toBe("needs_overwrite");
    await manager.reconcile();

    await manager.overwrite(id!);

    expect(api.updateTransfer).toHaveBeenLastCalledWith(id, "resume", { resetProgress: false });
    expect(api.jobs.get(id!)?.overwrite).toBe(true);
    expect(manager.getSnapshot()[0]?.status).toBe("queued");
  });

  it("applies pause, resume, cancel, and clear through engine APIs", async () => {
    const api = engineAPI();
    const manager = new SFTPTransferManager(api, 0);
    const id = await manager.addDownload({ alias: "edge", remotePath: "/queued.bin", kind: "file", totalBytes: 4 });
    await manager.pause(id);
    expect(manager.getSnapshot()[0]?.status).toBe("paused");
    await manager.resume(id);
    expect(manager.getSnapshot()[0]?.status).toBe("queued");
    await manager.cancel(id);
    expect(manager.getSnapshot()[0]?.status).toBe("cancelled");
    await manager.clearFinished();
    expect(manager.getSnapshot()).toEqual([]);
    expect(api.clearFinishedTransfers).toHaveBeenCalledOnce();
  });

  it("removes one failed job through the engine without clearing other history", async () => {
    const api = engineAPI();
    const first = await api.createTransfer({
      id: "transfer_failed1", batchId: "batch_failed01", batchName: "failed", batchKind: "file",
      alias: "edge", direction: "download", kind: "file", name: "failed", remotePath: "/failed", totalBytes: 4, lastModified: 0,
    });
    const second = await api.createTransfer({
      id: "transfer_done01", batchId: "batch_done0001", batchName: "done", batchKind: "file",
      alias: "edge", direction: "download", kind: "file", name: "done", remotePath: "/done", totalBytes: 4, lastModified: 0,
    });
    api.jobs.set(first.id, { ...first, status: "failed", allowedActions: ["retry", "cancel", "remove"], problem: "network" });
    api.jobs.set(second.id, { ...second, status: "completed", allowedActions: ["remove"] });
    const manager = new SFTPTransferManager(api, 0);
    await manager.reconcile();
    await manager.remove(first.id);
    expect(manager.getSnapshot().map((job) => job.id)).toEqual([second.id]);
    expect(api.removeTransfer).toHaveBeenCalledWith(first.id);
  });

  it("applies pause, resume, and cancel to every actionable transfer", async () => {
    const api = engineAPI();
    const manager = new SFTPTransferManager(api, 0);
    await manager.addDownload({ alias: "edge", remotePath: "/first.bin", kind: "file", totalBytes: 4 });
    await manager.addDownload({ alias: "edge", remotePath: "/second.bin", kind: "file", totalBytes: 4 });

    await manager.pauseAll();
    expect(manager.getSnapshot().map((job) => job.status)).toEqual(["paused", "paused"]);
    await manager.resumeAll();
    expect(manager.getSnapshot().map((job) => job.status)).toEqual(["queued", "queued"]);
    await manager.cancelAll();
    expect(manager.getSnapshot().map((job) => job.status)).toEqual(["cancelled", "cancelled"]);
  });

  it("replaces a stale browser cache when another WebView changes the engine", async () => {
    const api = engineAPI();
    const first = new SFTPTransferManager(api, 0);
    const second = new SFTPTransferManager(api, 0);
    const id = await first.addDownload({ alias: "edge", remotePath: "/shared.bin", kind: "file", totalBytes: 4 });
    await second.reconcile();
    await second.pause(id);
    await first.reconcile();
    expect(first.getSnapshot()[0]?.status).toBe("paused");
  });

  it("reattaches a matching browser File to an existing engine upload job", async () => {
    const api = engineAPI();
    const file = new File(["data"], "file.txt", { lastModified: 123 });
    const first = new SFTPTransferManager(api, 0);
    await first.addUploads([{ alias: "edge", remotePath: "/file.txt", localName: "file.txt", file }]);
    const reloaded = new SFTPTransferManager(api);
    await reloaded.reconcile();
    expect(reloaded.hasUploadSource(reloaded.getSnapshot()[0]!.id)).toBe(false);
    await reloaded.addUploads([{ alias: "edge", remotePath: "/file.txt", localName: "file.txt", file }]);
    await vi.waitFor(() => expect(reloaded.getSnapshot()[0]?.status).toBe("completed"));
    expect(api.createTransfer).toHaveBeenCalledOnce();
  });

  it("takes over an engine upload left running by a reloaded WebView", async () => {
    const api = engineAPI();
    const file = new File(["data"], "running.txt", { lastModified: 456 });
    const created = await api.createTransfer({
      id: "transfer_running1", batchId: "batch_running01", batchName: "running.txt", batchKind: "file",
      alias: "edge", direction: "upload", kind: "file", name: "running.txt", remotePath: "/running.txt",
      totalBytes: file.size, lastModified: file.lastModified,
    });
    await api.updateTransfer(created.id, "start");
    const reloaded = new SFTPTransferManager(api);
    await reloaded.reconcile();
    await reloaded.addUploads([{ alias: "edge", remotePath: "/running.txt", localName: "running.txt", file }]);
    await vi.waitFor(() => expect(reloaded.getSnapshot()[0]?.status).toBe("completed"));
    expect(api.updateTransfer).toHaveBeenCalledWith(created.id, "pause");
    expect(api.createTransfer).toHaveBeenCalledOnce();
  });

  it("throws away the part file an earlier page left and downloads from the first byte", async () => {
    const files = privateFileSystem();
    files.set("sshc-sftp-transfer_leftopfs.part", new Uint8Array([9, 9, 9, 9]));
    const api = engineAPI();
    const created = await api.createTransfer({
      id: "transfer_leftopfs", batchId: "batch_leftopfs", batchName: "left.bin", batchKind: "file",
      alias: "edge", direction: "download", kind: "file", name: "left.bin", remotePath: "/left.bin",
      totalBytes: 4, lastModified: 0,
    });
    // 前の画面は、ファイル全体を受け取って報告したが、保存していなかった。
    api.jobs.set(created.id, {
      ...created, transferredBytes: 4, downloadRevision: '"revision-earlier"',
      status: "failed", allowedActions: ["retry", "cancel"], problem: "connection_lost",
    });
    const manager = new SFTPTransferManager(api);
    await manager.reconcile();
    await manager.retry(created.id);
    await vi.waitFor(() => expect(manager.getSnapshot()[0]?.status).toBe("completed"));
    expect(api.updateTransfer).toHaveBeenCalledWith(created.id, "retry", { resetProgress: true });
    expect(api.streamDownload).toHaveBeenCalledOnce();
    const parts = api.saveDownload.mock.calls[0]![2];
    await expect(new Blob(parts).text()).resolves.toBe("data");
  });

  it("fails a download whose final checkpoint the engine refuses, without saving it", async () => {
    const api = engineAPI({
      // sshcエンジンは、全部のバイトを送ったあとに、リモートのファイルが変わったと知った。
      checkpointDownload: vi.fn(async () => { throw new Error("sftp_conflict"); }),
    });
    const manager = new SFTPTransferManager(api);
    await manager.reconcile();
    await manager.addDownload({ alias: "edge", remotePath: "/changed.bin", kind: "file", totalBytes: 4 });
    await vi.waitFor(() => expect(manager.getSnapshot()[0]?.status).toBe("failed"));
    expect(api.saveDownload).not.toHaveBeenCalled();
  });

  it("does not admit more than 200 cached engine jobs", async () => {
    const api = engineAPI();
    const manager = new SFTPTransferManager(api, 0);
    for (let index = 0; index < 200; index += 1) {
      await manager.addDownload({ alias: "edge", remotePath: `/file-${index}.bin`, kind: "file", totalBytes: 1 });
    }
    await expect(manager.addDownload({ alias: "edge", remotePath: "/overflow.bin", kind: "file", totalBytes: 1 })).rejects.toThrow("sftp_transfer_limit");
    expect(manager.getSnapshot()).toHaveLength(200);
  });

  it("refuses a choice of more transfers than the engine keeps, whatever is on the list", async () => {
    const api = engineAPI();
    const manager = new SFTPTransferManager(api, 0);
    const rows = Array.from({ length: maxTransferJobs + 1 }, (_, index) => ({
      sourceAlias: "edge", sourcePath: `/from-${index}`, targetAlias: "nas", targetPath: `/to-${index}`, kind: "file" as const, name: `from-${index}`, totalBytes: 1,
    }));
    await expect(manager.addRemoteTransfers(rows, "copy")).rejects.toMatchObject({ count: maxTransferJobs + 1 });
    expect(api.createTransfer).not.toHaveBeenCalled();
  });

  // sshcエンジンは、一覧がいっぱいのとき、終わった転送を古い順に外して新しい転送を受け付ける。
  it.each(["completed", "cancelled", "failed"] as const)("takes new transfers when the list is full of %s ones", async (status) => {
    const api = engineAPI();
    for (let index = 0; index < maxTransferJobs; index += 1) {
      const job = await api.createTransfer({
        id: `transfer_done${index}`, batchId: "batch_done0001", batchName: "done", batchKind: "file",
        alias: "edge", direction: "upload", kind: "file", name: `done-${index}`, remotePath: `/done-${index}`,
        totalBytes: 1, lastModified: 1,
      });
      api.jobs.set(job.id, { ...job, status });
    }
    const create = api.createTransfer.getMockImplementation()!;
    api.createTransfer.mockImplementation(async (input) => {
      const oldestFinished = [...api.jobs.values()].find((job) => job.status === status);
      if (oldestFinished !== undefined) api.jobs.delete(oldestFinished.id);
      return create(input);
    });
    const manager = new SFTPTransferManager(api, 0);
    await manager.reconcile();
    const upload = (name: string) => ({ alias: "edge", remotePath: `/${name}`, localName: name, file: new File(["x"], name) });

    await manager.addDownload({ alias: "edge", remotePath: "/new.bin", kind: "file", totalBytes: 1 });
    const admission = manager.reserveUploads([upload("a.txt"), upload("b.txt")]);
    await manager.addUploads([upload("a.txt"), upload("b.txt")], undefined, admission);
    await manager.addRemoteTransfers([{
      sourceAlias: "edge", sourcePath: "/from.txt", targetAlias: "nas", targetPath: "/to.txt", kind: "file", name: "from.txt", totalBytes: 1,
    }], "copy");
    expect(api.createTransfer.mock.calls.slice(maxTransferJobs).map(([input]) => input.name)).toEqual(["new.bin", "a.txt", "b.txt", "from.txt"]);
  });
});

// sshcエンジンが自分で行う転送（接続先の間のコピーと移動、ローカルのペインとの転送、削除）の結果の知らせ。
describe("the results of the transfers the engine runs", () => {
  type Operation = Parameters<SFTPTransferManager["addRemoteTransfers"]>[1];

  const notifyAndroidTransfer = vi.fn<(status: string) => void>();
  beforeEach(() => vi.stubGlobal("sshcAndroid", { notifyTransfer: notifyAndroidTransfer }));
  afterEach(() => {
    vi.unstubAllGlobals();
    notifyAndroidTransfer.mockClear();
  });

  function between(name: string) {
    return { sourceAlias: "pelican", sourcePath: `/srv/${name}`, targetAlias: "dunlin", targetPath: `/data/${name}`, kind: "file" as const, name, totalBytes: 1 };
  }

  // startedByThisPage は、この画面が始めた1件の転送と、sshcエンジンがその結果を出して一覧を読んだことにする関数を返す。
  async function startedByThisPage(operation: Operation) {
    const api = engineAPI();
    const manager = new SFTPTransferManager(api, 0);
    const [id] = await manager.addRemoteTransfers([between("backup.tar")], operation);
    return {
      api, manager, id: id!,
      async finish(result: "complete" | "fail") {
        await api.updateTransfer(id!, result, { problem: "sftp_permission_denied" });
        await manager.reconcile();
      },
    };
  }

  it.each(["copy", "move", "get", "put"] as const)("%sが完了か失敗すると、その結果を知らせる", async (operation) => {
    for (const [result, status] of [["complete", "completed"], ["fail", "failed"]] as const) {
      const { manager, id, finish } = await startedByThisPage(operation);
      expect(manager.getNoticeSnapshot()).toEqual([]);
      await finish(result);
      expect(manager.getNoticeSnapshot()).toMatchObject([{ jobId: id, status, name: "backup.tar", operation }]);
    }
  });

  it("削除は、失敗すると知らせ、完了しても知らせない", async () => {
    const failing = await startedByThisPage("delete");
    await failing.finish("fail");
    expect(failing.manager.getNoticeSnapshot()).toMatchObject([{ jobId: failing.id, status: "failed", operation: "delete" }]);

    const succeeding = await startedByThisPage("delete");
    await succeeding.finish("complete");
    expect(succeeding.manager.getSnapshot()).toMatchObject([{ status: "completed" }]);
    expect(succeeding.manager.getNoticeSnapshot()).toEqual([]);
    expect(notifyAndroidTransfer).toHaveBeenCalledTimes(1);
    expect(notifyAndroidTransfer).toHaveBeenCalledWith("failed");
  });

  it("知らせ終えた結果は、一覧を読み直してももう一度知らせない", async () => {
    const { manager, finish } = await startedByThisPage("copy");
    await finish("complete");
    manager.dismissNotices(manager.getNoticeSnapshot().map((notice) => notice.id));

    await manager.reconcile();
    expect(manager.getNoticeSnapshot()).toEqual([]);
    expect(notifyAndroidTransfer).toHaveBeenCalledTimes(1);
  });

  it("画面を開き直すと、その前に終わった転送の結果は知らせない", async () => {
    const { api, finish } = await startedByThisPage("copy");
    await finish("complete");
    const failed = await api.createTransfer({
      id: "transfer_earlier1", batchId: "batch_earlier001", batchName: "notes.txt", batchKind: "file", alias: "pelican",
      direction: "remote", operation: "delete", kind: "file", name: "notes.txt", remotePath: "/srv/notes.txt", totalBytes: -1, lastModified: 0,
    });
    await api.updateTransfer(failed.id, "fail", { problem: "sftp_permission_denied" });

    const reopened = new SFTPTransferManager(api, 0);
    await reopened.reconcile();
    expect(reopened.getSnapshot().map((job) => job.status)).toEqual(["completed", "failed"]);
    expect(reopened.getNoticeSnapshot()).toEqual([]);
  });

  it("失敗した転送を再実行すると、再実行した回の結果だけを知らせる", async () => {
    const { api, finish } = await startedByThisPage("copy");
    await finish("fail");
    // 開き直した画面で再実行しても、その画面が結果を知らせる。
    const reopened = new SFTPTransferManager(api, 0);
    await reopened.reconcile();
    const [job] = reopened.getSnapshot();

    await reopened.retry(job!.id);
    expect(reopened.getNoticeSnapshot()).toEqual([]);

    await api.updateTransfer(job!.id, "complete");
    await reopened.reconcile();
    expect(reopened.getNoticeSnapshot()).toMatchObject([{ jobId: job!.id, status: "completed" }]);
  });

  it("上書きを確かめてから続けた転送は、続けた画面がその結果を知らせる", async () => {
    const { api, manager, id } = await startedByThisPage("copy");
    await api.updateTransfer(id, "needs_overwrite");
    await manager.reconcile();
    expect(manager.getNoticeSnapshot()).toEqual([]);

    const reopened = new SFTPTransferManager(api, 0);
    await reopened.reconcile();
    await reopened.overwrite(id);
    await api.updateTransfer(id, "complete");
    await reopened.reconcile();
    expect(reopened.getNoticeSnapshot()).toMatchObject([{ jobId: id, status: "completed" }]);
  });

  // 途中で知らせると、残りの転送がまだ一覧に無いので、まとまりがそろったと見て「1件」と言ってしまう。
  it("一緒に始めた転送は、全部を一覧に加え終わるまで結果を知らせない", async () => {
    const api = engineAPI();
    const manager = new SFTPTransferManager(api, 0);
    const create = api.createTransfer.getMockImplementation()!;
    api.createTransfer.mockImplementation(async (input) => {
      if (input.name === "second.txt") {
        for (const id of api.jobs.keys()) await api.updateTransfer(id, "complete");
        await manager.reconcile();
        expect(manager.getSnapshot()).toMatchObject([{ name: "first.txt", status: "completed" }]);
        expect(manager.getNoticeSnapshot()).toEqual([]);
      }
      return create(input);
    });
    await manager.addRemoteTransfers([between("first.txt"), between("second.txt")], "copy");
    expect(manager.getNoticeSnapshot()).toMatchObject([{ name: "first.txt", status: "completed" }]);
  });

  it("一部しか始められなかったときも、始めた転送の結果は知らせる", async () => {
    const api = engineAPI();
    const manager = new SFTPTransferManager(api, 0);
    const create = api.createTransfer.getMockImplementation()!;
    api.createTransfer.mockImplementation(async (input) => {
      if (input.name === "second.txt") throw new Error("sftp_transfer_limit");
      return create(input);
    });
    await expect(manager.addRemoteTransfers([between("first.txt"), between("second.txt")], "copy")).rejects.toThrow("sftp_transfer_limit");

    for (const id of api.jobs.keys()) await api.updateTransfer(id, "complete");
    await manager.reconcile();
    expect(manager.getNoticeSnapshot()).toMatchObject([{ name: "first.txt", status: "completed" }]);
  });
});
