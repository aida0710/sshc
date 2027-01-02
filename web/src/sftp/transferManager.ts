import {
  refusedAsNotAdded, refusedByVaultLock, retryableTransferFailure, transferFailureCode, transferInterrupted, undeliveredToEngine, waitForTransferReconnect,
} from "./transferRecovery";
import { defaultLargeFileChunkBytes, defaultLargeFileParallelism, defaultLargeFileThreshold } from "./transferDefaults";
import { failureCode } from "../api/client";
import type { DownloadConnection } from "../api/downloadConnections";
import { createEndableRead } from "../api/endableRead";
import { engineApiBase } from "../api/remoteEngines";
import { createSftpApi, sftpApi, type TransferJob, type TransferJobList, type TransferKind, type TransferQueueMove } from "./api";
import { DownloadPlane } from "./downloadPlane";
import { TransferLedger, type ManagedTransferJob, type TransferNotice } from "./transferLedger";
import type { TransferManagerAPI, TransferPlaneContext } from "./transferPlane";
import { maxTransferJobs, requireSelectionWithinLimit } from "./transferSelectionLimit";
import { TransferSpeedometer } from "./transferProgress";
import { UndeliveredStops, type StopAction } from "./undeliveredStops";
import { fingerprintFile } from "./uploadFingerprint";
import { UploadPlane } from "./uploadPlane";
import { newIdentifier } from "../ui/randomIdentifier";
import { detectLocale } from "../i18n/locale";
import { messages } from "../i18n/messages";

export type { ManagedTransferJob, TransferNotice } from "./transferLedger";

// The engine keeps a batch's name as it is given, so the name of a batch of several items is written here, in the
// language of whoever starts it.
function severalItemsName(count: number): string {
  return messages[detectLocale()]["sftp.manager.batchItems"].replace("{count}", String(count));
}

// How long a job waits after the engine refused to start it.
const retryDelayMs = 500;

// The engine reads lastModified 0 as "not known" and leaves the remote time
// alone. Android WebView reports a file picked through a content URI without
// a modification time as -11644473600000 (the 1601 epoch), which the API
// rejects, so a time that is not positive is sent as not known.
function uploadLastModified(file: File): number {
  return Number.isSafeInteger(file.lastModified) && file.lastModified > 0 ? file.lastModified : 0;
}

export type UploadSelection = {
  alias: string;
  remotePath: string;
  localName: string;
  file: File;
};

export type RemoteTransferSelection = {
  sourceAlias: string;
  sourcePath: string;
  targetAlias: string;
  targetPath: string;
  kind: TransferKind;
  name: string;
  totalBytes: number;
  overwrite?: boolean;
};

export type UploadAdmission = {
  readonly count: number;
  release(): void;
};

function baseName(remotePath: string): string {
  const components = remotePath.split("/").filter(Boolean);
  return components[components.length - 1] ?? remotePath;
}

// Interruption は、ブラウザの転送が途中で止まったことである。stopped は、一時停止かキャンセルで止めたか。locked は、Vaultの
// ロックで止まったか。pausedToRequeue は、待機中へ戻すための一時停止を、この画面が済ませたか。
type Interruption = { readonly error: unknown; stopped: boolean; locked: boolean; pausedToRequeue: boolean };

// StopRequest は、頼み終えた一時停止かキャンセルである。delivered は、届いていなければ、つながって伝え終えたときに終わる。
type StopRequest = { delivered: Promise<void> };

// ListingWaiter は、sshcエンジンの一覧を次に読めるのを待っている転送である。giveUp は、待っても読めないと分かったときに呼ぶ。
type ListingWaiter = { proceed: () => void; giveUp: (reason: unknown) => void };

function stoppedOnPurpose(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function missingServerTransfer(error: unknown): boolean {
  const code = failureCode(error) || (error instanceof Error ? error.message : "");
  return code === "sftp_transfer_not_found";
}

// The engine keeps the queue; the browser runs the uploads and downloads
// that need its files or its save dialog, and mirrors remote-to-remote jobs
// the engine runs by itself. This class schedules that work and exposes
// the queue to the UI; the byte pushing lives in the two planes.
export class SFTPTransferManager {
  private readonly ledger = new TransferLedger();
  private readonly uploads: UploadPlane;
  private readonly downloads: DownloadPlane;
  private readonly speed: TransferSpeedometer;
  private readonly controllers = new Map<string, AbortController>();
  private readonly inFlight = new Set<string>();
  private readonly uploadAdmissions = new Set<UploadAdmission>();
  private readonly controlOperations = new Map<string, Promise<void>>();
  private readonly retryAfter = new Map<string, number>();
  private readonly connections = new Map<string, DownloadConnection>();
  private readonly undeliveredStops = new UndeliveredStops();
  private listingWaiters: ListingWaiter[] = [];
  // engineRemoved は、このsshcエンジンがリモートセッションの一覧から外されているか。追加し直されて一覧を読めるまで、
  // 転送を始めない。
  private engineRemoved = false;
  private readonly queuePoll = createEndableRead((signal) => this.reconcile(signal));
  private active = 0;
  private maxConcurrent: number;
  private processingStopped = false;
  private autoReconnect = false;
  private maxReconnectAttempts = 0;
  private excludePatterns: string[] = [];
  private largeFileThreshold = defaultLargeFileThreshold;
  private largeFileParallelism = defaultLargeFileParallelism;
  private largeFileChunkBytes = defaultLargeFileChunkBytes;

  constructor(
    private readonly api: TransferManagerAPI = sftpApi,
    concurrency = 2,
    private readonly now = () => Date.now(),
  ) {
    this.maxConcurrent = concurrency;
    this.speed = new TransferSpeedometer(now);
    const context: TransferPlaneContext = {
      ledger: this.ledger,
      arm: (id) => {
        const controller = new AbortController();
        this.controllers.set(id, controller);
        // 通信の合間に押して、届かなかった一時停止かキャンセルがあれば、次の通信を始めずに止める。
        if (this.undeliveredStops.actionOf(id) !== undefined) controller.abort();
        return controller;
      },
      progress: (id, transferredBytes, totalBytes) => this.recordProgress(id, transferredBytes, totalBytes),
      reconcile: () => this.reconcile(),
      settleStop: (id) => this.settleStop(id),
      complete: (id) => this.completeSavedDownload(id),
    };
    this.uploads = new UploadPlane(api, context);
    this.downloads = new DownloadPlane(api, context, now);
    api.downloadConnections.whenFreed(() => this.kick());
  }

  getSnapshot = (): readonly ManagedTransferJob[] => this.ledger.snapshot();
  getNoticeSnapshot = (): readonly TransferNotice[] => this.ledger.noticeSnapshot();
  getProcessingStopped = (): boolean => this.processingStopped;
  getMaxReconnectAttempts = (): number => this.maxReconnectAttempts;
  getExcludePatterns = (): readonly string[] => [...this.excludePatterns];
  hasUploadSource = (id: string): boolean => this.uploads.has(id);
  // Whether closing this page would cut a transfer short: the page is running
  // it, or holds the File of an upload waiting to run, which no other page has.
  hasBrowserTransfers = (): boolean => !this.engineRemoved && this.jobs.some((job) =>
    ((job.status === "running" || job.status === "reconnecting") && this.inFlight.has(job.id)) ||
    (job.status === "queued" && job.direction === "upload" && this.uploads.has(job.id)));
  // sshcエンジンの一覧を読めるようになるのを待っている転送があるか。ほかのエンジンを表示していても、読み続ける。
  waitsForListing = (): boolean => this.listingWaiters.length > 0;
  subscribe = (listener: () => void): (() => void) => this.ledger.subscribe(listener);
  subscribeNotices = (listener: () => void): (() => void) => this.ledger.subscribeNotices(listener);

  // pollQueue は、画面が一定の間隔で呼ぶ一覧の読み取りである。前の答えを待っているあいだは始めない。待つ相手がいなく
  // なったものは endQueuePoll で終わらせる。
  pollQueue(): Promise<void> { return this.queuePoll.start(); }
  endQueuePoll(): void { this.queuePoll.end(); }

  async reconcile(signal?: AbortSignal): Promise<void> {
    const requestedAt = this.ledger.generation();
    const listed = await this.listQueue(signal);
    const serverIds = new Set(listed.jobs.map((job) => job.id));
    if (listed.jobs.length > maxTransferJobs || serverIds.size !== listed.jobs.length) {
      throw new Error("sftp_transfer_limit");
    }
    if (!this.adoptQueue(listed, requestedAt)) {
      // Stale listing; the next poll lists again with the newer state.
      return;
    }
    for (const waiter of this.takeListingWaiters()) waiter.proceed();
    await this.downloads.removeOrphans(listed.jobs);
    this.kick();
  }

  private async listQueue(signal: AbortSignal | undefined): Promise<TransferJobList> {
    try {
      const listed = await this.api.listTransfers(signal);
      this.engineRemoved = false;
      return listed;
    } catch (error) {
      if (refusedAsNotAdded(error)) {
        this.engineRemoved = true;
        for (const waiter of this.takeListingWaiters()) waiter.giveUp(error);
      }
      throw error;
    }
  }

  private takeListingWaiters(): ListingWaiter[] {
    const waiters = this.listingWaiters;
    this.listingWaiters = [];
    return waiters;
  }

  // Only waiting jobs move, and the engine decides what "waiting" means at the
  // moment the request lands.
  async move(id: string, move: TransferQueueMove): Promise<void> {
    const job = this.ledger.find(id);
    if (job === undefined || job.status !== "queued") return;
    this.adoptQueue(await this.api.moveTransfer(id, move));
  }

  reserveUploads(selections: UploadSelection[]): UploadAdmission {
    const count = this.pendingUploadCount(selections);
    requireSelectionWithinLimit(count);
    if (this.unfinishedJobs() + this.reservedUploads() + count > maxTransferJobs) throw new Error("sftp_transfer_limit");
    let released = false;
    const admission: UploadAdmission = {
      count,
      release: () => {
        if (released) return;
        released = true;
        this.uploadAdmissions.delete(admission);
      },
    };
    this.uploadAdmissions.add(admission);
    return admission;
  }

  async addUploads(selections: UploadSelection[], batch?: { id?: string; name: string; kind: TransferKind }, admission?: UploadAdmission): Promise<string> {
    const newSelections = selections.filter((selection) => this.reattachable(selection) === undefined);
    requireSelectionWithinLimit(newSelections.length);
    const otherReserved = this.reservedUploads(admission);
    if (admission !== undefined && (!this.uploadAdmissions.has(admission) || newSelections.length > admission.count)) {
      throw new Error("sftp_transfer_limit");
    }
    if (this.unfinishedJobs() + otherReserved + newSelections.length > maxTransferJobs) throw new Error("sftp_transfer_limit");
    admission?.release();
    const batchId = batch?.id ?? newIdentifier();
    const batchName = batch?.name ?? selections[0]?.localName ?? "upload";
    const batchKind = batch?.kind ?? (selections.length > 1 ? "folder" : "file");
    for (const selection of selections) {
      const existing = this.reattachable(selection);
      if (existing !== undefined) {
        await this.reattachUpload(existing, selection.file);
        continue;
      }
      const id = newIdentifier();
      const job = await this.api.createTransfer({
        id, batchId, batchName, batchKind, alias: selection.alias, direction: "upload", kind: "file",
        name: selection.localName, remotePath: selection.remotePath, totalBytes: selection.file.size,
        lastModified: uploadLastModified(selection.file),
        largeFileThresholdBytes: this.largeFileThreshold,
        largeFileParallelism: this.largeFileParallelism,
        largeFileChunkBytes: this.largeFileChunkBytes,
      });
      this.uploads.attach(id, selection.file);
      this.ledger.replaceServer(job);
    }
    this.kick();
    return batchId;
  }

  async addDownload({ alias, remotePath, kind, totalBytes }: { alias: string; remotePath: string; kind: TransferKind; totalBytes: number }): Promise<string> {
    if (this.unfinishedJobs() + this.reservedUploads() >= maxTransferJobs) throw new Error("sftp_transfer_limit");
    const id = newIdentifier();
    const name = baseName(remotePath);
    const job = await this.api.createTransfer({
      id, batchId: newIdentifier(),
      batchName: name, batchKind: kind, alias,
      direction: "download", kind, name, remotePath, totalBytes, lastModified: 0,
    });
    this.downloads.prepare(id);
    this.ledger.replaceServer(job);
    this.kick();
    return id;
  }

  async addRemoteTransfers(selections: RemoteTransferSelection[], operation: "copy" | "move" | "delete" | "get" | "put"): Promise<string[]> {
    if (selections.length === 0) return [];
    requireSelectionWithinLimit(selections.length);
    if (this.unfinishedJobs() + this.reservedUploads() + selections.length > maxTransferJobs) throw new Error("sftp_transfer_limit");
    const batchId = newIdentifier();
    const batchName = selections.length === 1 ? selections[0]!.name : severalItemsName(selections.length);
    const batchKind: TransferKind = selections.length === 1 ? selections[0]!.kind : "folder";
    const ids: string[] = [];
    try {
      for (const selection of selections) {
        const id = newIdentifier();
        const job = await this.api.createTransfer({
          id, batchId, batchName, batchKind,
          alias: selection.targetAlias,
          sourceAlias: selection.sourceAlias,
          sourcePath: selection.sourcePath,
          operation,
          overwrite: selection.overwrite === true,
          direction: "remote",
          kind: selection.kind,
          name: selection.name,
          remotePath: selection.targetPath,
          totalBytes: selection.totalBytes,
          lastModified: 0,
        });
        this.ledger.replaceServer(job);
        ids.push(id);
      }
    } finally {
      // 全部を一覧に加えてから待ち始める。先に始めた転送は、残りを加えているあいだに完了することがあり、そこで知らせると、
      // まとまりがそろったと見て1件だけの完了を言ってしまう。途中で失敗しても、始めた転送の結果は知らせる。
      for (const id of ids) this.ledger.notifyWhenFinished(id);
    }
    await this.reconcile();
    return ids;
  }

  async pause(id: string): Promise<void> {
    const job = this.ledger.find(id);
    if (job === undefined || !job.allowedActions.includes("pause")) return;
    // 届くのを待っているキャンセルがあれば、一時停止に変えない（すべて一時停止など）。
    if (this.undeliveredStops.actionOf(id) === "cancel") return;
    const { delivered } = await this.requestStop(id, "pause", async () => {
      this.ledger.replaceServer(await this.api.updateTransfer(id, "pause"));
    });
    await delivered;
  }

  async resume(id: string): Promise<void> {
    const job = this.ledger.find(id);
    if (job === undefined || !job.allowedActions.includes("resume") || !this.networkReady(job)) return;
    const restart = job.direction === "download";
    if (restart) {
      this.downloads.restart(id);
      this.ledger.replace(id, { transferredBytes: 0, bytesPerSecond: 0, remainingSeconds: -1 });
    }
    this.adoptRestarted(await this.api.updateTransfer(id, "resume", { resetProgress: restart }));
  }

  async retry(id: string): Promise<void> {
    const job = this.ledger.find(id);
    if (job === undefined || !job.allowedActions.includes("retry") || !this.networkReady(job)) return;
    const restart = job.direction === "download";
    if (restart) this.downloads.restart(id);
    this.adoptRestarted(await this.api.updateTransfer(id, "retry", { resetProgress: restart }));
  }

  // adoptRestarted は、この画面が再開か再実行した転送を一覧に写し、動かす。sshcエンジンが行う転送は run を通らないので、
  // ここで結果を待ち始める。開き直す前に始めた転送も、この画面で動かし直したら、結果を知らせる。一覧に写す前に待つと、
  // 前の回の失敗をもう一度知らせてしまう。
  private adoptRestarted(restarted: TransferJob): void {
    this.ledger.replaceServer(restarted);
    if (restarted.direction === "remote") this.ledger.notifyWhenFinished(restarted.id);
    this.kick();
  }

  async retryFailed(batchId: string): Promise<void> {
    await Promise.all(this.jobs.filter((job) => job.batchId === batchId && job.status === "failed").map((job) => this.retry(job.id)));
  }

  async pauseAll(): Promise<void> {
    await Promise.all([...this.jobs]
      .filter((job) => job.allowedActions.includes("pause"))
      .map((job) => this.pause(job.id)));
  }

  async resumeAll(): Promise<void> {
    await Promise.all([...this.jobs]
      .filter((job) => job.allowedActions.includes("resume") && job.status !== "needs_overwrite")
      .map((job) => this.resume(job.id)));
  }

  async cancelAll(): Promise<void> {
    let firstFailure: unknown;
    const deliveries: Promise<void>[] = [];
    for (const job of [...this.jobs]) {
      try {
        deliveries.push((await this.requestCancel(job.id)).delivered);
      } catch (error) {
        firstFailure ??= error;
      }
    }
    if (firstFailure !== undefined) throw firstFailure;
    // 届かなかったものは、すべてを頼み終えてから待つ。1つずつ待つと、残りの転送が、つながったときに動き出す。
    await Promise.all(deliveries);
  }

  // Overwriting is a resume: the engine marks a job resumed from
  // needs_overwrite as allowed to replace the target. A browser upload also
  // needs its File still in memory, which networkReady checks.
  async overwrite(id: string): Promise<void> {
    const job = this.ledger.find(id);
    if (job === undefined || job.status !== "needs_overwrite") return;
    await this.resume(id);
  }

  async cancel(id: string): Promise<void> {
    const { delivered } = await this.requestCancel(id);
    await delivered;
  }

  private async requestCancel(id: string): Promise<StopRequest> {
    const job = this.ledger.find(id);
    if (job === undefined || !job.allowedActions.includes("cancel")) return { delivered: Promise.resolve() };
    return this.requestStop(id, "cancel", () => this.cancelJob(job));
  }

  private async cancelJob({ id, alias, remotePath, direction }: ManagedTransferJob): Promise<void> {
    if (direction === "upload") {
      try {
        await this.api.cancelUpload({ alias, id, remotePath });
      } catch (error) {
        if (missingServerTransfer(error)) {
          this.uploads.detach(id);
          await this.reconcile();
          return;
        }
        await this.reconcile().catch(() => undefined);
        throw error;
      }
      this.uploads.detach(id);
    } else {
      try {
        const updated = await this.api.updateTransfer(id, "cancel");
        this.ledger.replaceServer(updated);
      } catch (error) {
        if (!missingServerTransfer(error)) throw error;
      }
      await this.downloads.discard(id);
    }
    await this.reconcile();
  }

  async clearFinished(): Promise<void> {
    // Only jobs finished before the request are surely gone; one finishing
    // meanwhile is left to the next listing.
    const removed = this.jobs.filter((job) => job.status === "completed" || job.status === "cancelled").map((job) => job.id);
    await this.api.clearFinishedTransfers();
    this.ledger.removeServer(removed);
    for (const id of removed) {
      void this.downloads.discard(id);
    }
  }

  async remove(id: string): Promise<void> {
    const job = this.ledger.find(id);
    if (job === undefined || !job.allowedActions.includes("remove")) return;
    await this.api.removeTransfer(id);
    this.uploads.detach(id);
    await this.downloads.discard(id);
    this.ledger.removeServer([id]);
  }

  async clearFailed(): Promise<void> {
    let firstFailure: unknown;
    for (const job of [...this.jobs]) {
      if (job.status !== "failed" || !job.allowedActions.includes("remove")) continue;
      try {
        await this.remove(job.id);
      } catch (error) {
        firstFailure ??= error;
      }
    }
    if (firstFailure !== undefined) throw firstFailure;
  }

  dismissNotices(ids: readonly string[]): void {
    this.ledger.dismissNotices(ids);
  }

  private get jobs(): readonly ManagedTransferJob[] {
    return this.ledger.snapshot();
  }

  // unfinishedJobs は、sshcエンジンの一覧の場所を空けられない転送の数である。終わった転送（完了、キャンセル済み、失敗）は、
  // 一覧がいっぱいのとき、sshcエンジンが古い順に外して新しい転送を受け付けるので数えない。
  private unfinishedJobs(): number {
    return this.jobs.filter((job) => !["completed", "cancelled", "failed"].includes(job.status)).length;
  }

  // Takes the engine's queue and settings as the new truth. The settings
  // always apply. The jobs apply unconditionally when the listing answered a
  // mutation of ours, and only if nothing newer was applied meanwhile when it
  // came from a poll (requestedAt is the generation seen before that poll).
  private adoptQueue(listed: TransferJobList, requestedAt?: number): boolean {
    this.maxConcurrent = listed.maxConcurrent;
    this.processingStopped = listed.processingStopped === true;
    this.autoReconnect = listed.autoReconnect;
    this.maxReconnectAttempts = listed.maxReconnectAttempts;
    this.excludePatterns = [...(listed.excludePatterns ?? [])];
    for (const job of this.jobs) {
      if (job.status === "reconnecting" && (this.processingStopped || !this.autoReconnect || job.reconnectAttempt > this.maxReconnectAttempts)) this.controllers.get(job.id)?.abort();
    }
    this.largeFileThreshold = listed.largeFileThresholdBytes ?? defaultLargeFileThreshold;
    this.largeFileParallelism = listed.largeFileParallelism ?? defaultLargeFileParallelism;
    this.largeFileChunkBytes = listed.largeFileChunkBytes ?? defaultLargeFileChunkBytes;
    if (requestedAt === undefined) {
      this.ledger.replaceAllServer(listed.jobs);
      return true;
    }
    return this.ledger.adoptListing(listed.jobs, requestedAt);
  }

  // Whether the browser has what it takes to run the job right now: an
  // upload needs its File, which does not survive a reload.
  private networkReady(job: ManagedTransferJob): boolean {
    return job.direction === "remote" || job.direction === "download" || this.uploads.has(job.id);
  }

  // The listed job this selection is a second pick of: same file at the same
  // destination, waiting for its File after a reload.
  private reattachable(selection: UploadSelection): ManagedTransferJob | undefined {
    return this.jobs.find((job) => job.direction === "upload" && !this.uploads.has(job.id) &&
      ["queued", "running", "paused", "reattach", "failed", "needs_overwrite"].includes(job.status) &&
      job.alias === selection.alias && job.remotePath === selection.remotePath &&
      job.totalBytes === selection.file.size && job.lastModified === uploadLastModified(selection.file));
  }

  private async reattachUpload(existing: ManagedTransferJob, file: File): Promise<void> {
    this.uploads.attach(existing.id, file);
    if (existing.status === "running") {
      await this.api.updateTransfer(existing.id, "pause");
      this.ledger.replaceServer(await this.api.updateTransfer(existing.id, "resume"));
    } else if (existing.status === "paused" || existing.status === "reattach") {
      this.ledger.replaceServer(await this.api.updateTransfer(existing.id, "resume"));
    } else if (existing.status === "failed") {
      this.ledger.replaceServer(await this.api.updateTransfer(existing.id, "retry"));
    }
  }

  private pendingUploadCount(selections: UploadSelection[]): number {
    return selections.filter((selection) => this.reattachable(selection) === undefined).length;
  }

  // Slots held by admissions other than the given one.
  private reservedUploads(except?: UploadAdmission): number {
    return [...this.uploadAdmissions].reduce((sum, admission) => sum + (admission === except ? 0 : admission.count), 0);
  }

  private kick(): void {
    // The engine refuses a start while the queue is stopped. Asking anyway
    // would just spend a request per waiting job on every tick.
    if (this.processingStopped || this.engineRemoved) return;
    for (const job of this.jobs) {
      if (this.active >= this.maxConcurrent) return;
      if (job.status !== "queued" || job.direction === "remote" || this.inFlight.has(job.id) ||
        (this.retryAfter.get(job.id) ?? 0) > this.now() || !this.networkReady(job)) continue;
      // 受け取る接続が空いていないダウンロードは待機中のままにし、後ろのアップロードを先に始める。
      const connection = job.direction === "download" ? this.api.downloadConnections.reserve() : undefined;
      if (connection === null) continue;
      if (connection !== undefined) this.connections.set(job.id, connection);
      this.active += 1;
      this.inFlight.add(job.id);
      this.speed.start(job.id, job.transferredBytes);
      void this.run(job.id).finally(() => {
        this.active -= 1;
        this.inFlight.delete(job.id);
        this.controllers.delete(job.id);
        this.undeliveredStops.delivered(job.id);
        this.connections.delete(job.id);
        connection?.release();
        this.kick();
      });
    }
  }

  private async run(id: string): Promise<void> {
    let job = this.ledger.find(id);
    if (job === undefined) return;
    try {
      if (!await this.connectionReady(id)) throw new DOMException("stopped while waiting for a connection", "AbortError");
      let sourceFingerprint = "";
      if (job.direction === "upload") {
        const file = this.uploads.get(id);
        if (file === undefined) return;
        const controller = new AbortController();
        this.controllers.set(id, controller);
        sourceFingerprint = await fingerprintFile(file, controller.signal, () => this.ledger.find(id)?.status === "queued");
        const current = this.ledger.find(id);
        if (current === undefined || current.status !== "queued") return;
        if (current.sourceFingerprint && current.sourceFingerprint !== sourceFingerprint) {
          throw new Error("sftp_upload_source_changed");
        }
        job = this.ledger.find(id)!;
      }
      if (!await this.prepareServer(job)) return;
      await this.runWithReconnect(id, sourceFingerprint);
    } catch (error) {
      await this.recover(id, error);
    }
  }

  // connectionReady は、ダウンロードの接続が使えるようになるまで待つ。待っているあいだに一時停止やキャンセルをしたら false を返す。
  private async connectionReady(id: string): Promise<boolean> {
    const connection = this.connections.get(id);
    if (connection === undefined) return true;
    const controller = new AbortController();
    this.controllers.set(id, controller);
    try {
      await connection.ready(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    }
    return !controller.signal.aborted;
  }

  // runWithReconnect は、実行中の転送を最後まで流す。途中で止まって recover が流し直せるようにしたら、流し直す。
  private async runWithReconnect(id: string, sourceFingerprint: string): Promise<void> {
    while (true) {
      const job = this.ledger.find(id);
      if (job === undefined || job.status !== "running") return;
      try {
        if (job.direction === "upload") await this.uploads.run(id, sourceFingerprint);
        else await this.downloads.run(id);
        return;
      } catch (error) {
        if (!await this.recover(id, error)) return;
      }
    }
  }

  // recover は、途中で止まった転送がどうなったかをsshcエンジンに伝え、すぐに流し直せるなら true を返す。
  //
  // 回線が切れているあいだと、Vaultがロックされているあいだは、失敗も再接続も伝えられない。伝えないまま終えると、
  // sshcエンジンの一覧には転送中のまま残り、流す人がいなくなる。一覧を読めるようになるのを待ち、そのときの状態から続ける。
  // リモートセッションの一覧から外されたsshcエンジンは、待っても答えないので、そこで終える。
  private async recover(id: string, error: unknown): Promise<boolean> {
    const interruption: Interruption = { error, stopped: stoppedOnPurpose(error), locked: refusedByVaultLock(error), pausedToRequeue: false };
    // 開始を断られた転送は、伝えることが無い。一覧を読めてから開始し直す。
    let engineAnswers = !interruption.locked && !(undeliveredToEngine(error) && this.ledger.find(id)?.status === "queued");
    while (true) {
      try {
        if (!engineAnswers && !await this.nextListing(id)) interruption.stopped = true;
        return await this.settleInterruption(id, interruption);
      } catch (reportError) {
        if (!undeliveredToEngine(reportError)) {
          this.undeliveredStops.refused(id, reportError);
          await this.reconcile().catch(() => undefined);
          return false;
        }
        if (retryableTransferFailure(error)) interruption.locked ||= refusedByVaultLock(reportError);
        engineAnswers = false;
      }
    }
  }

  // nextListing は、sshcエンジンの一覧を次に読めるまで待つ。読むのは、画面が続けている定期的な読み取り（App の
  // usePolling）で、ロックを解除したときはすぐに読む。待っているあいだに一時停止やキャンセルをしたら、読めたときに false を
  // 返す。その要求も届いていないことがあり、覚えておかないと、止めた転送が動き出す。
  private async nextListing(id: string): Promise<boolean> {
    this.connections.get(id)?.suspend();
    this.ledger.forgetReceivedProgress(id);
    this.ledger.replace(id, { bytesPerSecond: 0, remainingSeconds: -1 });
    this.ledger.setStage(id, "waitingForEngine");
    const controller = new AbortController();
    this.controllers.set(id, controller);
    try {
      await new Promise<void>((proceed, giveUp) => { this.listingWaiters.push({ proceed, giveUp }); });
    } finally {
      this.ledger.clearStage(id);
    }
    return !controller.signal.aborted;
  }

  // settleInterruption は、止まった転送の今の状態に合わせて、sshcエンジンに次の状態を伝える。すぐに流し直せるなら true を
  // 返し、伝えられなければ投げる。
  private async settleInterruption(id: string, interruption: Interruption): Promise<boolean> {
    if (interruption.stopped || this.undeliveredStops.actionOf(id) !== undefined) {
      await this.deliverStop(id);
      return false;
    }
    const job = this.ledger.find(id);
    switch (job?.status) {
      case "queued":
        if (!undeliveredToEngine(interruption.error)) await this.reportFailure(job, interruption.error);
        return false;
      case "running":
      case "reconnecting":
        if (interruption.locked) return this.requeue(job, interruption);
        return this.reconnectOrFail(job, interruption.error);
      case "paused":
        return interruption.pausedToRequeue ? this.requeue(job, interruption) : false;
      case "completed":
        this.ledger.notify(job);
        return false;
      case "failed":
        if (job.problem === transferInterrupted && this.startsAgain(interruption)) await this.retry(id);
        else this.ledger.notify(job);
        return false;
      default:
        return false;
    }
  }

  // startsAgain は、sshcエンジンが待ちきれずに失敗にした転送（transferInterrupted）を、始めからやり直すかを決める。ロックは
  // 通信の失敗ではないので、自動で再開する設定によらずやり直す。
  private startsAgain({ error, locked }: Interruption): boolean {
    return locked || (this.autoReconnect && retryableTransferFailure(error));
  }

  // deliverStop は、止めた転送がsshcエンジンではまだ動いていることになっていれば、一時停止にする。一時停止かキャンセルが
  // 届かなかったときは、同じ要求を伝え直す。待機中の転送は、要求が届いたあとに再開したものかもしれないので、届かなかったと
  // 分かっているときだけ止める。
  private async deliverStop(id: string): Promise<void> {
    await this.controlOperations.get(id)?.catch(() => undefined);
    const job = this.ledger.find(id);
    if (job === undefined) return;
    const undelivered = this.undeliveredStops.actionOf(id);
    if (undelivered === "cancel") {
      if (job.allowedActions.includes("cancel")) await this.cancelJob(job);
      return;
    }
    const stillActive = job.status === "running" || job.status === "reconnecting" || (job.status === "queued" && undelivered === "pause");
    if (!stillActive) return;
    this.ledger.replaceServer(await this.api.updateTransfer(id, "pause"));
  }

  // requeue は、ロックで止まった転送を待機中へ戻す。順番と、アップロードで送った分は残る。
  private async requeue({ id, status }: ManagedTransferJob, interruption: Interruption): Promise<boolean> {
    if (status !== "paused") {
      this.ledger.replaceServer(await this.api.updateTransfer(id, "pause"));
      interruption.pausedToRequeue = true;
    }
    await this.resume(id);
    return false;
  }

  private async reconnectOrFail(job: ManagedTransferJob, error: unknown): Promise<boolean> {
    if (!retryableTransferFailure(error) || !this.autoReconnect || this.processingStopped) {
      await this.reportFailure(job, error);
      return false;
    }
    let waiting = job;
    if (job.status === "running") {
      if (job.reconnectAttempt >= this.maxReconnectAttempts) {
        await this.reportFailure(job, error);
        return false;
      }
      waiting = await this.api.updateTransfer(job.id, "reconnect");
      this.ledger.replaceServer(waiting);
    }
    return this.startAfterReconnectDelay(waiting, error);
  }

  private async startAfterReconnectDelay(waiting: ManagedTransferJob, error: unknown): Promise<boolean> {
    const { id } = waiting;
    const controller = new AbortController();
    this.controllers.set(id, controller);
    const waited = await waitForTransferReconnect(controller.signal, Date.parse(waiting.reconnectAt) - this.now()).then(() => true, () => false);
    if (!waited || !await this.connectionReady(id)) {
      await this.deliverStop(id);
      return false;
    }
    if (this.ledger.find(id)?.status !== "reconnecting") return false;
    if (this.processingStopped || !this.autoReconnect || waiting.reconnectAttempt > this.maxReconnectAttempts) {
      await this.reportFailure(waiting, error);
      return false;
    }
    if (waiting.direction === "download") this.downloads.restart(id);
    const resumed = await this.api.updateTransfer(id, "start");
    this.ledger.replaceServer(resumed);
    return resumed.status === "running";
  }

  // reportFailure は、投げられたエラーに合わせて、少し待ってから開始を頼み直すか、上書きの確認を求めるか、失敗として
  // sshcエンジンに記録する。
  private async reportFailure({ id, direction, overwrite }: ManagedTransferJob, error: unknown): Promise<void> {
    const code = transferFailureCode(error);
    if (code === "sftp_transfer_limit" || code === "sftp_transfer_state") {
      this.retryAfter.set(id, this.now() + retryDelayMs);
      await this.reconcile().catch(() => undefined);
      globalThis.setTimeout(() => {
        this.retryAfter.delete(id);
        this.kick();
      }, retryDelayMs);
      return;
    }
    if (code === "sftp_exists" && direction === "upload" && !overwrite) {
      this.ledger.replaceServer(await this.api.updateTransfer(id, "needs_overwrite"));
      return;
    }
    const failed = await this.api.updateTransfer(id, "fail", { problem: code });
    this.ledger.replaceServer(failed);
    this.ledger.notify(failed);
  }

  private async settleStop(id: string): Promise<void> {
    await this.controlOperations.get(id)?.catch(() => undefined);
    if (this.undeliveredStops.actionOf(id) !== undefined) throw new DOMException("stopped before the save", "AbortError");
  }

  // completeSavedDownload は、保存を終えたダウンロードの完了を伝える。ファイルはもう保存してあり、受け取り直すと2つになるので、
  // 届くまで完了を送り直す。
  private async completeSavedDownload(id: string): Promise<TransferJob> {
    while (true) {
      try {
        return await this.api.updateTransfer(id, "complete");
      } catch (error) {
        if (!undeliveredToEngine(error)) throw error;
      }
      await this.nextListing(id);
      const job = this.ledger.find(id);
      if (job?.status === "completed") return job;
      this.ledger.setStage(id, "saving");
    }
  }

  private async prepareServer(job: ManagedTransferJob): Promise<boolean> {
    await this.controlOperations.get(job.id);
    const current = this.ledger.find(job.id);
    if (current?.status !== "queued") return false;
    const started = await this.api.updateTransfer(job.id, "start");
    this.retryAfter.delete(job.id);
    this.ledger.replaceServer(started);
    return started.status === "running";
  }

  private recordProgress(id: string, transferredBytes: number, totalBytes: number): void {
    const job = this.ledger.find(id);
    if (job === undefined) return;
    const progress = this.speed.measure(job, transferredBytes, totalBytes);
    if (job.direction === "download") this.ledger.setReceivedProgress(id, progress);
    else this.ledger.replace(id, progress);
  }

  // requestStop は、転送を止めて、一時停止かキャンセルをsshcエンジンに頼む。この画面が受け持っている転送の要求が届かなければ
  // 覚えておき、つながったときに run の側が伝える（deliverStop）。
  private async requestStop(id: string, action: StopAction, request: () => Promise<void>): Promise<StopRequest> {
    this.controllers.get(id)?.abort();
    const operation = request();
    // A pause or cancel in flight must land before the next start is asked for.
    this.controlOperations.set(id, operation);
    try {
      await operation;
      // 一時停止が届いても、そのあとに押して届かなかったキャンセルは、まだ伝わっていない。
      if (action === "cancel" || this.undeliveredStops.actionOf(id) !== "cancel") this.undeliveredStops.delivered(id);
      return { delivered: Promise.resolve() };
    } catch (error) {
      if (!undeliveredToEngine(error) || !this.inFlight.has(id)) throw error;
      const delivered = this.undeliveredStops.remember(id, action);
      // 断られるのを待つあいだに始まった通信を止める。
      this.controllers.get(id)?.abort();
      return { delivered };
    } finally {
      if (this.controlOperations.get(id) === operation) this.controlOperations.delete(id);
    }
  }
}

export const sftpTransferManager = new SFTPTransferManager();

const runTargetTransferManagers = new Map<string, SFTPTransferManager>();

// transferManagerFor is the transfer queue of an engine: this machine's (runTarget null), or a run target's. Each
// engine keeps one for as long as the page lives, so an upload or a download the browser runs goes on while another
// engine is shown.
export function transferManagerFor(runTarget: string | null): SFTPTransferManager {
  if (runTarget === null) return sftpTransferManager;
  const known = runTargetTransferManagers.get(runTarget);
  if (known !== undefined) return known;
  const made = new SFTPTransferManager(createSftpApi(engineApiBase(runTarget)));
  runTargetTransferManagers.set(runTarget, made);
  return made;
}

// allTransferManagers are the queues made so far: this machine's, and each run target's that was shown.
export function allTransferManagers(): SFTPTransferManager[] {
  return [sftpTransferManager, ...runTargetTransferManagers.values()];
}

// transferManagersToFollow are the queues the page keeps reading: the one of the engine shown, and every other one
// this browser is moving a file for. A queue behind another engine with nothing of this browser's is left alone, so
// that an engine nobody looks at is not asked every few seconds.
export function transferManagersToFollow(shownRunTarget: string | null): SFTPTransferManager[] {
  return queuesToFollow(transferManagerFor(shownRunTarget), allTransferManagers());
}

// queuesToFollow picks, among `all`, the queue shown and the others this browser is moving a file for.
export function queuesToFollow(shown: SFTPTransferManager, all: readonly SFTPTransferManager[]): SFTPTransferManager[] {
  return [shown, ...all.filter((manager) => manager !== shown && (manager.hasBrowserTransfers() || manager.waitsForListing()))];
}
