import { holdPartFile, whenPartFileUnused } from "./partFileLock";
import type { ManagedTransferJob } from "./transferLedger";

export type DownloadSink = {
  root: FileSystemDirectoryHandle;
  name: string;
  handle: FileSystemFileHandle;
  writer: FileSystemWritableFileStream;
  position: number;
  // The stored prefix could not be trusted and the download restarts from 0.
  reset: boolean;
};

function partName(id: string): string {
  return `sshc-sftp-${id}.part`;
}

function opfsRoot(): Promise<FileSystemDirectoryHandle> | null {
  if (typeof globalThis.navigator?.storage?.getDirectory !== "function") return null;
  return globalThis.navigator.storage.getDirectory();
}

// Partial downloads land in the origin's private file system so a reload
// can pick up where it left off. Without that storage open() yields null
// and the caller buffers in memory instead.
export class DownloadSinkStore {
  private readonly sinks = new Map<string, DownloadSink>();
  // この画面が使っている一時ファイルの印を外す関数。書き終えたあとも、ブラウザの保存が読み終えるまで残す。
  private readonly holds = new Map<string, () => void>();

  get(id: string): DownloadSink | undefined {
    return this.sinks.get(id);
  }

  async open(job: ManagedTransferJob): Promise<DownloadSink | null> {
    const existing = this.sinks.get(job.id);
    if (existing !== undefined) return existing;
    try {
      const root = await opfsRoot();
      if (root === null) return null;
      if (!this.holds.has(job.id)) this.holds.set(job.id, await holdPartFile(job.id));
      const name = partName(job.id);
      const handle = await root.getFileHandle(name, { create: true });
      const writer = await handle.createWritable({ keepExistingData: true });
      const storedSize = (await handle.getFile()).size;
      const invalidStoredSize = storedSize < 0 || (job.totalBytes >= 0 && storedSize > job.totalBytes);
      const reset = invalidStoredSize || (storedSize !== job.transferredBytes && job.downloadRevision === "");
      if (reset) await writer.truncate(0);
      const position = reset ? 0 : storedSize;
      await writer.seek(position);
      const sink = { root, name, handle, writer, reset, position };
      this.sinks.set(job.id, sink);
      return sink;
    } catch {
      return null;
    }
  }

  // Flags a sink so that the next run throws its prefix away.
  markReset(id: string): void {
    const sink = this.sinks.get(id);
    if (sink !== undefined) sink.reset = true;
  }

  // finish は、最後まで書いた一時ファイルを確定する。もう書かないので開き直さない（開き直すと、ファイル全体がもう一度
  // 写される）。閉じた sink は忘れ、受け取り直すときは open が新しく作る。
  async finish(id: string, sink: DownloadSink): Promise<void> {
    this.sinks.delete(id);
    await this.commit(sink);
  }

  // Closes and deletes the part file, whether or not this store opened it.
  async discard(id: string): Promise<void> {
    await this.deletePart(id);
    this.letGo(id);
  }

  private letGo(id: string): void {
    this.holds.get(id)?.();
    this.holds.delete(id);
  }

  private async deletePart(id: string): Promise<void> {
    const sink = this.sinks.get(id);
    this.sinks.delete(id);
    if (sink !== undefined) {
      await sink.writer.close().catch(() => undefined);
      await sink.root.removeEntry(sink.name).catch(() => undefined);
      return;
    }
    try {
      const root = await opfsRoot();
      await root?.removeEntry(partName(id)).catch(() => undefined);
    } catch { /* OPFS is optional. */ }
  }

  // removeOrphans は、kept に無い転送の一時ファイルを消す。ほかのタブやほかのsshcエンジンの一覧が使っているものは残す。
  async removeOrphans(kept: Set<string>): Promise<void> {
    for (const id of [...this.holds.keys()]) if (!kept.has(id)) this.letGo(id);
    try {
      const root = await opfsRoot();
      if (root === null) return;
      const entries = (root as unknown as { values(): AsyncIterable<FileSystemHandle> }).values();
      for await (const entry of entries) {
        const match = /^sshc-sftp-(.+)\.part$/.exec(entry.name);
        const id = match?.[1];
        if (id !== undefined && !kept.has(id)) await whenPartFileUnused(id, () => root.removeEntry(entry.name).catch(() => undefined));
      }
    } catch { /* OPFS is optional. */ }
  }

  // Makes the bytes written so far durable and confirms the file agrees
  // with the position before the engine is told about it.
  async checkpoint(sink: DownloadSink): Promise<void> {
    await this.commit(sink);
    sink.writer = await sink.handle.createWritable({ keepExistingData: true });
    await sink.writer.seek(sink.position);
  }

  private async commit(sink: DownloadSink): Promise<void> {
    await sink.writer.close();
    const committed = await sink.handle.getFile();
    if (committed.size !== sink.position) throw new Error("sftp_download_checkpoint_failed");
  }
}
