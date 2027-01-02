import { notifyAndroidTransfer } from "../android/native";
import type { TransferJob } from "./api";

// TransferStage は、sshcエンジンの一覧には無い、この画面だけが知っている転送の段階である。
//   waitingForEngine: 途中で止まったが、sshcエンジンにまだ伝えられていない（回線の切断、Vaultのロック）。
//   saving: ダウンロードを最後まで受け取り、確かめてブラウザの保存先へ渡している。
export type TransferStage = "waitingForEngine" | "saving";

// ReceivedProgress は、この画面が受け取っているダウンロードの進み具合である。
type ReceivedProgress = Pick<TransferJob, "transferredBytes" | "bytesPerSecond" | "remainingSeconds">;

export type ManagedTransferJob = TransferJob & { stage?: TransferStage };

// TransferNotice は、転送が完了したか失敗したことの知らせである。batchId は、一緒に始めた転送のまとまり。operation は、
// sshcエンジンが行う転送（direction が remote）が、コピー、移動、ローカルとの転送（get・put）、削除のどれか。
export type TransferNotice = {
  id: string;
  jobId: string;
  batchId: string;
  status: "completed" | "failed";
  name: string;
  direction: ManagedTransferJob["direction"];
  operation: ManagedTransferJob["operation"];
  problem: string;
};

// transferNoticeId は、転送のその回の結果の知らせの名前である。同じ転送を再実行すると attempt が増え、別の知らせになる。
export function transferNoticeId(job: Pick<ManagedTransferJob, "id" | "status" | "attempt">): string {
  return `${job.id}:${job.status}:${job.attempt}`;
}

// The browser's copy of the engine's transfer queue, and the completion
// notices raised from it. Every change goes through commit, so a store
// subscribed to the snapshot sees one new array per change and nothing else.
export class TransferLedger {
  // listed は、sshcエンジンの一覧に、この画面が動かした量と速度を重ねた写しである。jobs は、そこに転送の段階を重ねて画面に
  // 見せるもので、段階が変わると listed から作り直す（段階のために外した操作が元に戻る）。
  private listed: ManagedTransferJob[] = [];
  private jobs: ManagedTransferJob[] = [];
  private notices: TransferNotice[] = [];
  private readonly listeners = new Set<() => void>();
  private readonly noticeListeners = new Set<() => void>();
  // Counts the engine answers applied to single jobs: a job created, changed
  // or removed. A listing that was requested before such an answer is older
  // than it, even if it arrives later.
  private mutationGeneration = 0;
  // awaitingResult は、この画面が送り終えた転送と、この画面がsshcエンジンに頼んだ転送のうち、まだ完了か失敗と分かっていない
  // ものの id である（notifyWhenFinished）。送り終えた直後に読んだ一覧が古いと（adoptListing が捨てる）、まだ転送中のことがある。
  // ここに無い転送（ほかの画面が始めたもの、開き直す前に終わったもの）の結果は、知らせない。
  private readonly awaitingResult = new Set<string>();
  // stages は、一覧を読み直しても消さないので、sshcエンジンの写しとは別に持ち、写しを替えるたびに付け直す。
  private readonly stages = new Map<string, TransferStage>();
  // handedOver は、ブラウザかAndroidの保存に渡したダウンロードの id である。
  private readonly handedOver = new Set<string>();
  // received も同じに付け直す。sshcエンジンへの報告はまとめて送るので、一覧の数は受け取った数より遅れている。
  private readonly received = new Map<string, ReceivedProgress>();

  snapshot(): readonly ManagedTransferJob[] {
    return this.jobs;
  }

  noticeSnapshot(): readonly TransferNotice[] {
    return this.notices;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  subscribeNotices(listener: () => void): () => void {
    this.noticeListeners.add(listener);
    return () => this.noticeListeners.delete(listener);
  }

  find(id: string): ManagedTransferJob | undefined {
    return this.jobs.find((job) => job.id === id);
  }

  replace(id: string, changes: Partial<ManagedTransferJob>): void {
    this.commit(this.listed.map((job) => job.id === id ? { ...job, ...changes } : job));
  }

  setStage(id: string, stage: TransferStage): void {
    this.stages.set(id, stage);
    this.commit(this.listed);
  }

  clearStage(id: string): void {
    if (this.stages.delete(id)) this.commit(this.listed);
  }

  // setHandedOver は、ダウンロードを保存に渡したことを覚える。渡したファイルは取り戻せないので、保存に失敗するか、
  // sshcエンジンに完了を伝え終えるまで、一時停止もキャンセルも受け付けない。
  setHandedOver(id: string, handedOver: boolean): void {
    if (this.handedOver.has(id) === handedOver) return;
    if (handedOver) this.handedOver.add(id);
    else this.handedOver.delete(id);
    this.commit(this.listed);
  }

  setReceivedProgress(id: string, progress: ReceivedProgress & Pick<TransferJob, "totalBytes">): void {
    const { totalBytes: _, ...received } = progress;
    this.received.set(id, received);
    this.replace(id, progress);
  }

  // この画面が受け取るのをやめた転送は、次に読む一覧の数に従う。
  forgetReceivedProgress(id: string): void {
    this.received.delete(id);
  }

  // Takes the engine's view of one job, appending it when it is new here.
  replaceServer(updated: TransferJob): void {
    this.mutationGeneration += 1;
    this.commit(this.listed.some((job) => job.id === updated.id)
      ? this.listed.map((job) => job.id === updated.id ? updated : job)
      : [...this.listed, updated]);
  }

  // Drops jobs the engine has just removed. A listing requested before the
  // removal still holds them and must not bring them back.
  removeServer(ids: readonly string[]): void {
    this.mutationGeneration += 1;
    const removed = new Set(ids);
    this.commit(this.listed.filter((job) => !removed.has(job.id)));
  }

  // The generation to remember before requesting a listing from the engine.
  generation(): number {
    return this.mutationGeneration;
  }

  // Takes the whole queue the engine returned in answer to a mutation of ours
  // (settings, reordering). It is the newest state, so it also outranks any
  // listing still in flight.
  replaceAllServer(jobs: ManagedTransferJob[]): void {
    this.mutationGeneration += 1;
    this.commit(jobs);
  }

  // Takes the engine's whole queue, unless a single-job answer applied since
  // the listing was requested: that answer (a start, a pause, a failure) is
  // newer than the listing, and letting the listing win would put a running
  // job back to queued with nobody left to push it. Returns whether it applied.
  adoptListing(jobs: ManagedTransferJob[], requestedAt: number): boolean {
    if (requestedAt !== this.mutationGeneration) return false;
    this.commit(jobs);
    return true;
  }

  private withReceivedProgress(job: ManagedTransferJob): ManagedTransferJob {
    const received = this.received.get(job.id);
    if (received === undefined || job.status !== "running") return job;
    // 最後まで受け取ったあとは、もう流れていない。直前の速度を残すと、まだ受け取っているように見える。
    return this.stages.get(job.id) === "saving"
      ? { ...job, ...received, bytesPerSecond: 0, remainingSeconds: -1 }
      : { ...job, ...received };
  }

  private withStage(job: ManagedTransferJob): ManagedTransferJob {
    const stage = this.stages.get(job.id);
    const withheld = this.withheldActions(job.id);
    if (stage === undefined && withheld.length === 0) return job;
    return {
      ...job, ...(stage === undefined ? {} : { stage }),
      allowedActions: job.allowedActions.filter((action) => !withheld.includes(action)),
    };
  }

  // withheldActions は、sshcエンジンは受け付けるが、この画面では効かない操作である。受け取り終えたダウンロードを一時停止しても、
  // 再開すると先頭から受け取り直すだけなので、保存に渡す前もキャンセルだけを残す。
  private withheldActions(id: string): readonly TransferJob["allowedActions"][number][] {
    if (this.handedOver.has(id)) return ["pause", "cancel"];
    return this.stages.get(id) === "saving" ? ["pause"] : [];
  }

  private commit(jobs: ManagedTransferJob[]): void {
    this.listed = jobs.map((job) => this.withReceivedProgress(job));
    this.jobs = this.listed.map((job) => this.withStage(job));
    this.notifyAwaitedResults();
    for (const listener of this.listeners) listener();
  }

  // notifyWhenFinished は、この画面が送り終えたか、sshcエンジンに頼んだ転送の結果を知らせる。今の写しがまだ完了か失敗と
  // 言っていなければ、そう分かったとき（次に一覧や答えを受け取ったとき）に知らせる。
  notifyWhenFinished(id: string): void {
    this.awaitingResult.add(id);
    this.notifyAwaitedResults();
  }

  // notifyAwaitedResults は、結果を待っている転送のうち、完了か失敗と分かったものを知らせる。取り消された・一覧から
  // 消えた転送は、もう待たない。
  private notifyAwaitedResults(): void {
    for (const id of this.awaitingResult) {
      const job = this.find(id);
      if (job?.status === "completed" || job?.status === "failed") this.notify(job);
      else if (job !== undefined && job.status !== "cancelled") continue;
      this.awaitingResult.delete(id);
    }
  }

  // Raises a notice for a job that just finished; repeats of the same
  // attempt are ignored so that a reconcile cannot announce it twice.
  // 新しい知らせは、同じ転送の前の知らせ（前の回の失敗など）に替わる。知らせは転送ごとに1つなので、転送の数より
  // 増えない。画面は、出した完了と閉じた失敗を dismissNotices で外す。
  //
  // 削除の完了は知らせない。ペインの一覧から行が消えるので分かる。
  notify(job: ManagedTransferJob): void {
    if (job.status !== "completed" && job.status !== "failed") return;
    if (job.status === "completed" && job.operation === "delete") return;
    const notice: TransferNotice = {
      id: transferNoticeId(job), jobId: job.id, batchId: job.batchId, status: job.status,
      name: job.name, direction: job.direction, operation: job.operation, problem: job.problem,
    };
    if (this.notices.some((current) => current.id === notice.id)) return;
    this.notices = [...this.notices.filter((current) => current.jobId !== job.id), notice];
    notifyAndroidTransfer(job.status);
    for (const listener of this.noticeListeners) listener();
  }

  dismissNotices(ids: readonly string[]): void {
    const dismissed = new Set(ids);
    if (!this.notices.some((notice) => dismissed.has(notice.id))) return;
    this.notices = this.notices.filter((notice) => !dismissed.has(notice.id));
    for (const listener of this.noticeListeners) listener();
  }
}
