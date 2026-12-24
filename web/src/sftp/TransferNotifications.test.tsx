import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Translate } from "../i18n/context";
import { en } from "../i18n/messages";
import { toastVisibleMs } from "../ui/ExpiringToast";
import { ToastProvider } from "../ui/ToastProvider";
import type { ManagedTransferJob, TransferNotice } from "./transferManager";

const showBrowserNotification = vi.hoisted(() => vi.fn());
vi.mock("../ui/browserNotifications", () => ({ showBrowserNotification }));

// manager は、転送の一覧と完了・失敗の知らせを持つ、転送の管理の代わりである。
const manager = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const noticeListeners = new Set<() => void>();
  let jobs: unknown[] = [];
  let notices: unknown[] = [];
  return {
    set(next: { jobs?: unknown[]; notices?: unknown[] }) {
      if (next.jobs !== undefined) {
        jobs = next.jobs;
        for (const listener of listeners) listener();
      }
      if (next.notices !== undefined) {
        notices = next.notices;
        for (const listener of noticeListeners) listener();
      }
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => jobs,
    subscribeNotices: (listener: () => void) => {
      noticeListeners.add(listener);
      return () => noticeListeners.delete(listener);
    },
    getNoticeSnapshot: () => notices,
    dismissNotices: vi.fn((ids: readonly string[]) => {
      notices = notices.filter((notice) => !ids.includes((notice as TransferNotice).id));
      for (const listener of noticeListeners) listener();
    }),
    retry: vi.fn<(id: string) => Promise<void>>(async () => undefined),
    reconcile: vi.fn(async () => undefined),
  };
});

vi.mock("./transferManager", () => ({ sftpTransferManager: manager }));

const { TransferNotifications, notifyBackgroundTransfers } = await import("./TransferNotifications");

function job(name: string, overrides: Partial<ManagedTransferJob> = {}): ManagedTransferJob {
  return {
    id: name, batchId: "batch-pelican", batchName: "batch", batchKind: "file", alias: "pelican", sourceAlias: "", sourcePath: "",
    operation: "", direction: "upload", kind: "file", name, remotePath: `/srv/${name}`, totalBytes: 100, transferredBytes: 100,
    bytesPerSecond: 0, remainingSeconds: -1, status: "completed", allowedActions: ["remove"], attempt: 1, reconnectAttempt: 0,
    reconnectAt: "", problem: "", lastModified: 0, expectedRevision: "", sourceFingerprint: "", overwrite: false,
    downloadRevision: "", downloadParts: [], createdAt: "", updatedAt: "",
    ...overrides,
  };
}

function noticeOf(transfer: ManagedTransferJob): TransferNotice {
  return {
    id: `${transfer.id}:${transfer.status}:${transfer.attempt}`, jobId: transfer.id, batchId: transfer.batchId,
    status: transfer.status as TransferNotice["status"], name: transfer.name, direction: transfer.direction,
    operation: transfer.operation, problem: transfer.problem,
  };
}

function failed(name: string, overrides: Partial<ManagedTransferJob> = {}): ManagedTransferJob {
  return job(name, { status: "failed", problem: "sftp_permission_denied", allowedActions: ["retry", "remove"], ...overrides });
}

function showNotices() {
  render(<ToastProvider><TransferNotifications /></ToastProvider>);
}

describe("the notices of finished transfers", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    manager.set({ jobs: [], notices: [] });
  });
  afterEach(() => vi.useRealTimers());

  it("4件のアップロードが完了すると、1つの知らせにまとめ、ほかの成功の知らせと同じ時間で消す", () => {
    const uploads = ["alpha.txt", "beta.txt", "gamma.txt", "delta.txt"].map((name) => job(name));
    showNotices();
    act(() => manager.set({ jobs: uploads, notices: uploads.map(noticeOf) }));

    expect(screen.getByText("4 uploads completed")).toBeInTheDocument();
    expect(screen.queryByText(/^Upload completed/)).not.toBeInTheDocument();

    act(() => { vi.advanceTimersByTime(toastVisibleMs); });
    expect(screen.queryByText("4 uploads completed")).not.toBeInTheDocument();
  });

  it("同じまとまりにまだ送っている転送があるあいだは知らせず、そろったら1つで知らせる", () => {
    const alpha = job("alpha.txt");
    showNotices();
    act(() => manager.set({ jobs: [alpha, job("beta.txt", { status: "running" })], notices: [noticeOf(alpha)] }));
    expect(screen.queryByText(/completed/)).not.toBeInTheDocument();

    const beta = job("beta.txt");
    act(() => manager.set({ jobs: [alpha, beta], notices: [noticeOf(alpha), noticeOf(beta)] }));
    expect(screen.getByText("2 uploads completed")).toBeInTheDocument();
  });

  it("知らせが出ているあいだに続いた完了は、まとまりが違っても同じ知らせに数を足す", () => {
    const alpha = job("alpha.txt", { batchId: "batch-alpha" });
    const backup = job("backup.tar", { batchId: "batch-backup", direction: "download" });
    showNotices();
    act(() => manager.set({ jobs: [alpha], notices: [noticeOf(alpha)] }));
    expect(screen.getByText("Upload completed: alpha.txt")).toBeInTheDocument();

    act(() => { vi.advanceTimersByTime(1_000); });
    act(() => manager.set({ jobs: [alpha, backup], notices: [noticeOf(backup)] }));
    expect(screen.getByText("2 transfers completed")).toBeInTheDocument();
    expect(screen.queryByText("Upload completed: alpha.txt")).not.toBeInTheDocument();

    act(() => { vi.advanceTimersByTime(toastVisibleMs - 1); });
    expect(screen.getByText("2 transfers completed")).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(1); });
    expect(screen.queryByText("2 transfers completed")).not.toBeInTheDocument();
  });

  it("失敗は消えずに残り、件数と理由を言い、失敗した転送をまとめて再実行できる", async () => {
    const failures = [failed("alpha.txt"), failed("beta.txt")];
    showNotices();
    act(() => manager.set({ jobs: failures, notices: failures.map(noticeOf) }));

    expect(screen.getByRole("alert")).toHaveTextContent("2 uploads failed. Permission denied. Check the permissions on the host.");
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(screen.getByRole("alert")).toBeInTheDocument();

    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Retry failed transfers (2)" })); });
    expect(manager.retry).toHaveBeenCalledWith("alpha.txt");
    expect(manager.retry).toHaveBeenCalledWith("beta.txt");
  });

  it("再実行した転送は失敗でなくなったときに知らせから外れ、再実行できなかった転送は残る", async () => {
    const failures = [failed("alpha.txt"), failed("beta.txt")];
    showNotices();
    act(() => manager.set({ jobs: failures, notices: failures.map(noticeOf) }));

    // beta.txt は、今は再実行できない（転送の管理が何もせずに返る）。
    manager.retry.mockImplementation(async (id: string) => {
      if (id === "alpha.txt") manager.set({ jobs: [{ ...failures[0]!, status: "queued", allowedActions: ["cancel"] }, failures[1]!] });
    });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Retry failed transfers (2)" })); });

    expect(screen.getByRole("alert")).toHaveTextContent("Upload failed: beta.txt.");
    expect(screen.getByRole("button", { name: "Retry" })).toBeEnabled();
    manager.retry.mockImplementation(async () => undefined);
  });

  it("1件の失敗は名前を言い、閉じるまで残る", () => {
    const failure = failed("alpha.txt");
    showNotices();
    act(() => manager.set({ jobs: [failure], notices: [noticeOf(failure)] }));

    expect(screen.getByRole("alert")).toHaveTextContent("Upload failed: alpha.txt. Permission denied.");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("転送の一覧で再実行した失敗は、知らせから外す", () => {
    const failure = failed("alpha.txt");
    showNotices();
    act(() => manager.set({ jobs: [failure], notices: [noticeOf(failure)] }));
    expect(screen.getByRole("alert")).toBeInTheDocument();

    act(() => manager.set({ jobs: [{ ...failure, status: "queued", allowedActions: ["cancel"] }] }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

const notice: TransferNotice = {
  id: "job-1:completed:1",
  jobId: "job-1",
  batchId: "batch-1",
  status: "completed",
  name: "backup.tar",
  direction: "download",
  operation: "",
  problem: "",
};

describe("transfer browser notifications", () => {
  beforeEach(() => showBrowserNotification.mockClear());

  it("delivers each transfer once while the tab is in the background", () => {
    const delivered = new Set<string>();
    const t: Translate = (key, values) => key === "sftp.manager.download"
      ? "Download"
      : `${values?.direction} completed: ${values?.name}`;

    notifyBackgroundTransfers({ notices: [notice], delivered, t, hidden: true });
    notifyBackgroundTransfers({ notices: [notice], delivered, t, hidden: true });

    expect(showBrowserNotification).toHaveBeenCalledOnce();
    expect(showBrowserNotification).toHaveBeenCalledWith({
      title: "sshc",
      body: "Download completed: backup.tar",
      tag: "sshc-transfer-job-1",
    });
  });

  it("marks foreground notices as seen without displaying them later", () => {
    const delivered = new Set<string>();
    const t: Translate = (key) => key;

    notifyBackgroundTransfers({ notices: [notice], delivered, t, hidden: false });
    notifyBackgroundTransfers({ notices: [notice], delivered, t, hidden: true });

    expect(showBrowserNotification).not.toHaveBeenCalled();
  });

  it("says why a background transfer failed in words instead of its code", () => {
    const failedNotice: TransferNotice = { ...notice, id: "job-1:failed:1", status: "failed", problem: "sftp_permission_denied" };
    const t: Translate = (key, values) =>
      en[key].replace(/\{(\w+)\}/g, (_, name: string) => String(values?.[name] ?? ""));

    notifyBackgroundTransfers({ notices: [failedNotice], delivered: new Set<string>(), t, hidden: true });

    expect(showBrowserNotification).toHaveBeenCalledWith(expect.objectContaining({
      body: "Download failed: backup.tar. Permission denied. Check the permissions on the host.",
    }));
  });

  it("names a copy between two hosts as a copy, not a download", () => {
    const copied: TransferNotice = { ...notice, direction: "remote", operation: "copy" };
    const t: Translate = (key, values) =>
      en[key].replace(/\{(\w+)\}/g, (_, name: string) => String(values?.[name] ?? ""));

    notifyBackgroundTransfers({ notices: [copied], delivered: new Set<string>(), t, hidden: true });

    expect(showBrowserNotification).toHaveBeenCalledWith(expect.objectContaining({ body: "Copy completed: backup.tar" }));
  });
});
