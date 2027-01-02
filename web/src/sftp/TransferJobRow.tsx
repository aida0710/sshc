import { useSftpTransferManager } from "./useSftpTransferManager";
import { useId, useState } from "react";
import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { Icon, type IconName } from "../ui/icons";
import { formatBytes, formatDuration } from "../ui/format";
import { type ManagedTransferJob } from "./transferManager";
import { getDisplayedTransferOperation, type DisplayedTransferOperation } from "./displayedTransferOperation";
import { getDisplayedTransferStatus, type DisplayedTransferStatus } from "./transferQueueSummaryModel";
import { TransferJobRoute } from "./TransferJobRoute";
import { TransferExclusionSummary } from "./TransferExclusionSummary";
import { sftpTransferProblemText } from "./sftpProblemText";
import { WorkingMark } from "../ui/WorkingMark";
import { ProgressLine } from "../ui/ProgressLine";
import { usePendingResult } from "../ui/usePendingResult";
import type { RunTransferControl } from "./useTransferControl";
import { IconButton } from "../ui/IconButton";
import { Button } from "../ui/surface";

const statusLabelKeys: Record<DisplayedTransferStatus, MessageKey> = {
  queued: "sftp.manager.status.queued", running: "sftp.manager.status.running", saving: "sftp.manager.status.saving",
  reconnecting: "sftp.manager.status.reconnecting", paused: "sftp.manager.status.paused",
  reattach: "sftp.manager.status.reattach", needs_overwrite: "sftp.manager.status.needs_overwrite",
  reconcile: "sftp.manager.status.reconcile", completed: "sftp.manager.status.completed",
  failed: "sftp.manager.status.failed", cancelled: "sftp.manager.status.cancelled",
};

function statusClass(status: DisplayedTransferStatus): string {
  if (status === "failed") return "text-danger";
  if (status === "completed") return "text-live";
  if (status === "needs_overwrite" || status === "reconcile") return "text-notice-ink";
  return "text-ink-muted";
}

// progressLineColor は、行の下の進み具合の線の色である。ペインのヘッダーの下の線と同じに、失敗は赤、止まっているか
// ユーザーを待っているものは注意の色、ほかはさし色にする。
function progressLineColor(status: DisplayedTransferStatus): string {
  if (status === "failed") return "text-danger";
  if (status === "paused" || status === "reattach" || status === "needs_overwrite" || status === "reconcile" || status === "reconnecting") return "text-notice-ink";
  return "text-accent";
}

const operationIcons: Record<DisplayedTransferOperation, IconName> = {
  upload: "upload", download: "download", copy: "arrowLeftRight", move: "arrowLeftRight", delete: "delete",
};

// 行の右の操作の並びが使う幅。
// - スマホ: 44pxのアイコン3つか、［Overwrite］とアイコン2つが1段に収まり、アイコン4つは2段に折れて、ファイル名の幅を残す。
// - PC: ［上書き］のある行と無い行で、左の状態の列がずれないように、［Overwrite］とアイコン2つの幅を下限にする。
const controlsWidth = "max-w-[10.75rem] md:min-w-36 md:max-w-none mobile-layout:max-w-[10.75rem]";

// A job's controls wait for the engine, which can take a moment over a slow
// route. The pressed one turns into a spinner until the engine answers, so a
// press is seen to have been taken and is not sent twice.
function JobAction({ label, icon, tone = "text-ink-muted", disabled = false, onClick }: {
  label: string; icon: IconName; tone?: string; disabled?: boolean; onClick: () => Promise<unknown>;
}) {
  const control = usePendingResult();
  return <button type="button" aria-label={label} title={label} disabled={disabled || control.pending} aria-busy={control.pending || undefined} onClick={() => control.watch(onClick())}
    className={`flex size-11 shrink-0 items-center justify-center rounded-md hover:bg-hover md:size-8 mobile-layout:size-11 ${tone}`}>
    {control.pending ? <WorkingMark className="size-4" /> : <Icon name={icon} className="size-4" />}
  </button>;
}

// OverwriteAction は、転送先のファイルを置き換えて続けるボタン。取り消せない操作なので、アイコンだけにせず文字で書く。
function OverwriteAction({ onClick }: { onClick: () => Promise<unknown> }) {
  const t = useTranslate();
  const overwriting = usePendingResult();
  return <Button small className="shrink-0 text-notice-ink!" busy={overwriting.pending} busyLabel={t("busy.overwriting")}
    onClick={() => overwriting.watch(onClick())}>{t("sftp.overwrite")}</Button>;
}

export function TransferJobRow({ job, waiting, processingStopped, maxReconnectAttempts, runControl }: {
  job: ManagedTransferJob;
  waiting: readonly ManagedTransferJob[];
  processingStopped: boolean;
  maxReconnectAttempts: number;
  runControl: RunTransferControl;
}) {
  const sftpTransferManager = useSftpTransferManager();
  const t = useTranslate();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const detailsId = useId();
  const hasSource = sftpTransferManager.hasUploadSource(job.id);
  const displayedStatus = getDisplayedTransferStatus(job, hasSource);
  // The engine also uses reconciliation_required as an in-flight marker;
  // explain it only after the displayed status asks for a destination check.
  const hasProblem = job.problem !== "" && (job.problem !== "sftp_reconciliation_required" || displayedStatus === "reconcile");
  const sourceMissing = job.direction === "upload" && !hasSource &&
    (job.status === "queued" || job.status === "paused" || job.status === "reattach" || job.status === "needs_overwrite");
  const total = Math.max(job.totalBytes >= 0 ? job.totalBytes : job.transferredBytes, 1);
  const capacity = job.operation === "delete" ? `${job.transferredBytes}/${Math.max(job.totalBytes, 0)}`
    : job.totalBytes < 0 ? formatBytes(job.transferredBytes) : `${formatBytes(job.transferredBytes)} / ${formatBytes(job.totalBytes)}`;
  const status = processingStopped && displayedStatus === "queued" ? t("sftp.manager.status.held") : t(statusLabelKeys[displayedStatus]);
  return <li className="min-w-0 border-b border-line/50 last:border-b-0">
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-3 py-2 md:grid-cols-[minmax(10rem,1.3fr)_minmax(8rem,1fr)_auto]">
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-2">
          <Icon name={operationIcons[getDisplayedTransferOperation(job)]} className="size-3.5 text-ink-muted" />
          <span className="truncate text-sm font-medium" title={job.name}>{job.name}</span>
        </div>
        <TransferJobRoute job={job} compact />
      </div>
      <div className="col-start-1 row-start-2 min-w-0 space-y-1 text-xs tabular-nums md:col-start-2 md:row-start-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-ink-muted">
          <span>{capacity}</span>
          {job.bytesPerSecond > 0 ? <span>{formatBytes(job.bytesPerSecond)}/s</span> : null}
          {job.remainingSeconds >= 0 && displayedStatus === "running" ? <span>{t("sftp.manager.remaining", { duration: formatDuration(job.remainingSeconds, t) })}</span> : null}
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className={statusClass(displayedStatus)}>{status}</span>
          {job.status === "reconnecting" ? <span className="text-notice-ink">{t("sftp.manager.reconnectAttempt", { attempt: job.reconnectAttempt, maximum: maxReconnectAttempts })}</span> : null}
        </div>
      </div>
      {hasProblem ? <p className="col-span-2 row-start-3 text-xs text-ink-muted md:col-start-2 md:row-start-2">{sftpTransferProblemText(t, job)}</p> : null}
      <div className={`col-start-2 row-span-2 row-start-1 flex flex-wrap items-center justify-end md:col-start-3 md:row-span-1 ${controlsWidth}`}>
        {job.status === "queued" && waiting.length > 1 ? <>
          <JobAction label={t("sftp.manager.moveUp", { name: job.name })} icon="arrowUp" disabled={waiting[0]?.id === job.id} onClick={() => runControl(() => sftpTransferManager.move(job.id, "up"))} />
          <JobAction label={t("sftp.manager.moveDown", { name: job.name })} icon="arrowDown" disabled={waiting[waiting.length - 1]?.id === job.id} onClick={() => runControl(() => sftpTransferManager.move(job.id, "down"))} />
        </> : null}
        {!sourceMissing && job.allowedActions.includes("pause") ? <JobAction label={t("sftp.transfer.pause")} icon="pause" onClick={() => runControl(() => sftpTransferManager.pause(job.id))} /> : null}
        {!sourceMissing && job.allowedActions.includes("resume") && job.status !== "needs_overwrite" ? <JobAction label={t("sftp.transfer.resume")} icon="play" onClick={() => runControl(() => sftpTransferManager.resume(job.id))} /> : null}
        {job.allowedActions.includes("retry") ? <JobAction label={t("sftp.manager.retry")} icon="sync" onClick={() => runControl(() => sftpTransferManager.retry(job.id))} /> : null}
        {!sourceMissing && job.allowedActions.includes("resume") && job.status === "needs_overwrite" ? <OverwriteAction onClick={() => runControl(() => sftpTransferManager.overwrite(job.id))} /> : null}
        {job.allowedActions.includes("cancel") ? <JobAction label={t("sftp.cancel")} icon="close" tone="text-danger" onClick={() => runControl(() => sftpTransferManager.cancel(job.id))} /> : null}
        {job.allowedActions.includes("remove") ? <JobAction label={t("sftp.manager.remove")} icon="minus" onClick={() => runControl(() => sftpTransferManager.remove(job.id))} /> : null}
        <IconButton label={t(detailsOpen ? "sftp.manager.hideDetails" : "sftp.manager.showDetails", { name: job.name })} size="panel"
          aria-expanded={detailsOpen} aria-controls={detailsId} onClick={() => setDetailsOpen((value) => !value)}>
          <Icon name="chevronRight" className={`size-4 ${detailsOpen ? "rotate-90" : ""}`} />
        </IconButton>
      </div>
    </div>
    <ProgressLine label={t("sftp.manager.progress", { name: job.name })} percent={Math.min(100, Math.round((100 * job.transferredBytes) / total))}
      className={progressLineColor(displayedStatus)} />
    {detailsOpen ? <div id={detailsId} className="space-y-2 bg-toolbar/30 px-3 py-3 text-xs">
      <TransferJobRoute job={job} />
      <TransferExclusionSummary patterns={job.excludePatterns ?? []} />
    </div> : null}
  </li>;
}
