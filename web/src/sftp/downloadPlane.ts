import { retryableTransferFailure, TransferPublicationUncertain } from "./transferRecovery";
import { AndroidSaveCancelled } from "../android/native";
import type { BrowserSave } from "../ui/saveFile";
import { downloadCheckpointInterval } from "./downloadCheckpointInterval";
import { DownloadSinkStore, type DownloadSink } from "./downloadSinks";
import type { ManagedTransferJob } from "./transferLedger";
import type { TransferManagerAPI, TransferPlaneContext } from "./transferPlane";

type DownloadAPI = Pick<TransferManagerAPI, "updateTransfer" | "checkpointDownload" | "streamDownload" | "saveDownload">;

// Downloads buffered in memory stop here; beyond that only a sink can hold them.
const fallbackDownloadLimit = 64 << 20;

// 答えが長さを伝えなかったときに、進み具合の全体の大きさとして渡す値。今の大きさのままにする。
const sizeNotAnnounced = -1;

// How long a finished download's part file and object URL outlive the moment
// they were handed to the browser's save. The browser reads them right after
// click(), at local disk speed, and never says when it has finished; ten
// minutes covers copying tens of gigabytes. Without this bound they would stay
// as long as the job is listed, which with the auto-clear setting at 0 means
// until the list is cleared by hand.
export const browserSaveRetentionMs = 10 * 60_000;

// A browser's save this page still backs, and when it was handed over.
type HeldBrowserSave = { save: BrowserSave; handedAt: number };

// Streams remote files into the browser and hands them to the save dialog.
// Bytes go to a durable sink when the browser offers one, otherwise to an
// in-memory buffer; either way the engine is told the checkpoint reached.
export class DownloadPlane {
  private readonly chunks = new Map<string, Uint8Array[]>();
  private readonly sinks = new DownloadSinkStore();
  // Finished downloads that this page handed to the browser's save, which may
  // still be reading them. Their part file and object URL stay until the job
  // leaves the list or browserSaveRetentionMs has passed; what a closed page
  // leaves behind, the next page's first reconcile deletes.
  private readonly browserSaves = new Map<string, HeldBrowserSave>();

  constructor(
    private readonly api: DownloadAPI,
    private readonly context: TransferPlaneContext,
    private readonly now: () => number,
  ) {}

  // A new job starts with an empty buffer.
  prepare(id: string): void {
    this.chunks.set(id, []);
  }

  // ダウンロードは途中から取り直せない。次の実行は先頭から受け取る。
  restart(id: string): void {
    this.chunks.set(id, []);
    this.sinks.markReset(id);
  }

  // Drops the buffer, the browser's save and the part file of a job that is
  // gone or cancelled.
  async discard(id: string): Promise<void> {
    this.chunks.delete(id);
    this.releaseBrowserSave(id);
    await this.sinks.discard(id);
  }

  // Lets go of what nothing will read again: the browser's saves of jobs the
  // engine no longer lists or that were handed over browserSaveRetentionMs
  // ago, and the part files of those jobs and of finished ones, except a
  // finished one whose save this page still holds.
  removeOrphans(listed: readonly ManagedTransferJob[]): Promise<void> {
    const listedIds = new Set(listed.map((job) => job.id));
    const now = this.now();
    for (const [id, held] of [...this.browserSaves]) {
      if (!listedIds.has(id) || now - held.handedAt >= browserSaveRetentionMs) this.releaseBrowserSave(id);
    }
    return this.sinks.removeOrphans(new Set(listed
      .filter((job) => !["completed", "cancelled"].includes(job.status) || this.browserSaves.has(job.id))
      .map((job) => job.id)));
  }

  async run(id: string): Promise<void> {
    const { ledger } = this.context;
    try { await this.receiveAndSave(id); }
    finally {
      ledger.setHandedOver(id, false);
      ledger.clearStage(id);
      ledger.forgetReceivedProgress(id);
    }
  }

  private async receiveAndSave(id: string): Promise<void> {
    const { ledger } = this.context;
    let job = ledger.find(id);
    if (job === undefined) return;
    const sink = await this.sinks.open(job);
    const chunks = this.chunks.get(id) ?? [];
    this.chunks.set(id, chunks);

    // ダウンロードは途中から取り直さない。sshcエンジンはファイルを読みながら送り、送った内容を
    // 手元に残さないので、続きが同じ内容のものだと確かめられない。前の実行が残した分
    // （再読み込みの前に受け取った分、切れた接続で受け取った分）は捨て、先頭から受け取る。
    const leftover = job.transferredBytes > 0 || chunks.length > 0 || (sink !== null && (sink.position > 0 || sink.reset));
    if (leftover) {
      chunks.length = 0;
      if (sink !== null) {
        await sink.writer.truncate(0);
        await sink.writer.seek(0);
        sink.position = 0;
        sink.reset = false;
        await this.sinks.checkpoint(sink);
      }
      ledger.replace(id, { transferredBytes: 0, downloadRevision: "", bytesPerSecond: 0, remainingSeconds: -1 });
      await this.api.updateTransfer(id, "progress", { transferredBytes: 0, resetProgress: true });
      if (ledger.find(id) === undefined) return;
    }
    await this.stream(id, sink, chunks);
    const parts = sink !== null ? [await sink.handle.getFile()] : chunks.map((chunk) => new Uint8Array(chunk));
    // キャンセルが効くのは、ここまでである。頼んだキャンセルの答えを待たずに渡すと、キャンセルしたファイルが保存される。
    await this.context.settleStop(id);
    job = ledger.find(id);
    if (job === undefined || job.status !== "running") return;
    ledger.setHandedOver(id, true);
    let save;
    try { save = await this.api.saveDownload(job.remotePath, job.kind === "folder", parts); }
    catch (error) {
      ledger.setHandedOver(id, false);
      if (error instanceof AndroidSaveCancelled) {
        ledger.replaceServer(await this.api.updateTransfer(id, "cancel"));
        await this.discard(id);
        return;
      }
      if (retryableTransferFailure(error)) throw new TransferPublicationUncertain();
      throw error;
    }
    if (save === null) await this.sinks.discard(id);
    else this.browserSaves.set(id, { save, handedAt: this.now() });
    let completed;
    try { completed = await this.context.complete(id); }
    catch { await this.context.reconcile().catch(() => undefined); throw new TransferPublicationUncertain(); }
    this.chunks.delete(id);
    ledger.replaceServer(completed);
    ledger.notify(completed);
  }

  private releaseBrowserSave(id: string): void {
    this.browserSaves.get(id)?.save.release();
    this.browserSaves.delete(id);
  }

  // ダウンロード全体を、sshcエンジンから先頭から受け取る。再接続の回数の上限はmanagerが持ち、
  // やり直すときは先頭から受け取り直す。
  //
  // 受け取った分は、確定した位置が進むほど大きくなるまとまりで報告する
  // （downloadCheckpointInterval）。報告のたびにpart fileを確定し、ブラウザが確かに持っている位置を
  // sshcエンジンへ伝える。OPFSのwritableを確定すると、そこまでのファイル全体が写されるので、
  // まとまりを固定の大きさにすると、写す量がファイルの大きさの2乗で増える。
  // sshcエンジンは、送っているあいだに変わったファイルの最後の報告を断り、送ったファイルの大きさを
  // 答える。保存まで進んだダウンロードは、sshcエンジンが内容を確かめ終え、最後まで届いたものである。
  private async stream(id: string, sink: DownloadSink | null, chunks: Uint8Array[]): Promise<void> {
    const { ledger } = this.context;
    const job = ledger.find(id);
    if (job === undefined || job.status !== "running") return;
    let responseRevision = "";
    let position = 0;
    let uncheckpointedBytes = 0;

    const report = async (): Promise<ManagedTransferJob> => {
      if (responseRevision === "") throw new Error("download_revision_missing");
      const acknowledged = await this.api.checkpointDownload(id, position, responseRevision);
      uncheckpointedBytes = 0;
      if (ledger.find(id) !== undefined) this.context.progress(id, position, acknowledged.totalBytes);
      return acknowledged;
    };

    const controller = this.context.arm(id);
    await this.api.streamDownload({
      alias: job.alias, jobId: id, remotePath: job.remotePath, directory: job.kind === "folder",
    }, {
      signal: controller.signal,
      onRevision: (revision) => {
        responseRevision = revision;
        ledger.replace(id, { downloadRevision: revision });
      },
      onChunk: async (chunk, total) => {
        if (responseRevision === "") throw new Error("download_revision_missing");
        // 報告は、次の分が届いてからその手前までにする。sshcエンジンは、送った内容を確かめ終えるまで
        // 最後までの報告を断るが、届いた分が最後かどうかは、ここでは分からないことがある。
        if (uncheckpointedBytes >= downloadCheckpointInterval(position - uncheckpointedBytes)) {
          if (sink !== null) await this.sinks.checkpoint(sink);
          await report();
        }
        if (sink !== null) {
          await sink.writer.write(new Uint8Array(chunk));
          sink.position += chunk.byteLength;
        } else {
          if (position + chunk.byteLength > fallbackDownloadLimit) {
            throw new Error("sftp_download_storage_unsupported");
          }
          chunks.push(chunk);
        }
        position += chunk.byteLength;
        uncheckpointedBytes += chunk.byteLength;
        if (ledger.find(id) !== undefined) this.context.progress(id, position, total ?? sizeNotAnnounced);
      },
    });
    // 答えが正常に終わっていても、途中までしか届いていないことがある。中継の答えは長さを先に伝えないので、
    // sshcエンジンが最後の報告への答えで言う大きさと比べる。
    ledger.setStage(id, "saving");
    if (sink !== null) await this.sinks.finish(id, sink);
    const { totalBytes } = await report();
    if (totalBytes >= 0 && position < totalBytes) throw new Error("sftp_connection_lost");
  }
}
