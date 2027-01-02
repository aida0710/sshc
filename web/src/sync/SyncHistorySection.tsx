import type { ReactNode } from "react";
import { tagClass } from "../ui/Tag";
import type { SyncDirection, SyncHistoryDiff } from "../api/sync";
import { PageSection } from "../ui/page";
import type { Translate } from "../i18n/context";
import type { Locale } from "../i18n/locale";
import { hintText } from "../ui/form";
import { formatDateTime } from "../ui/format";
import { Button, Notice } from "../ui/surface";
import { usePendingAction } from "../ui/usePendingAction";
import { formatStorageBytes } from "./SyncResultCard";
import { syncHistoryRelationLabelKeys } from "./syncMessageKeys";
import type { HistoryState } from "./useSyncRemoteState";
import { PanelState } from "../ui/PanelState";
import { SyncChangedPaths } from "./SyncChangedPaths";

type SyncHistorySectionProps = {
  busy: boolean;
  direction: SyncDirection;
  historyDiff: SyncHistoryDiff | null;
  historyState: HistoryState;
  keyConfigured: boolean;
  locale: Locale;
  selectedKey: string | null;
  // 選んだ履歴の差分を読めなかった理由か、復元を確認できなかった理由の知らせ。
  failure: ReactNode;
  t: Translate;
  onPreview: (key: string) => Promise<void>;
  onRefresh: () => void;
  onSelect: (key: string) => void;
};

export function SyncHistorySection({
  busy,
  direction,
  historyDiff,
  historyState,
  keyConfigured,
  locale,
  selectedKey,
  failure,
  t,
  onPreview,
  onRefresh,
  onSelect,
}: SyncHistorySectionProps) {
  // 戻す前の確認を作っている間は、押した［確認］だけを busy にする。
  const pending = usePendingAction<"restore">();
  const selected =
    historyState.phase === "ready" && selectedKey !== null
      ? historyState.value.revisions.find(
          (revision) => revision.key === selectedKey,
        )
      : undefined;

  return (
    <PageSection
      heading={t("sync.historyHeading")}
      headingId="sync-history-heading"
      hint={t("sync.historyHint")}
      actions={
        <Button small disabled={busy || !keyConfigured || historyState.phase === "loading"} onClick={onRefresh}>
          {t("sync.historyRefresh")}
        </Button>
      }
    >

      {historyState.phase === "idle" ? (
        <p className={hintText}>{t("sync.historyNeedsKey")}</p>
      ) : historyState.phase === "loading" ? (
        <PanelState layout="line" tone="loading" title={t("sync.historyLoading")} />
      ) : historyState.phase === "error" ? (
        <Notice tone="danger">{historyState.message}</Notice>
      ) : (
        <div className="border-t border-line pt-3">
          <p className={hintText}>
            {t("sync.historySummary", {
              count: historyState.value.revisions.length,
              size: formatStorageBytes(historyState.value.downloadedBytes, locale),
            })}
          </p>
          {historyState.value.historyTruncated ||
          historyState.value.downloadTruncated ? (
            <p className="mt-1 text-xs text-notice-ink">
              {t("sync.historyTruncated")}
            </p>
          ) : null}
          {historyState.value.skipped > 0 ? (
            <p className="mt-1 text-xs text-notice-ink">
              {t("sync.historySkipped", {
                count: historyState.value.skipped,
              })}
            </p>
          ) : null}

          <div className="mt-3 grid gap-3 lg:grid-cols-[minmax(0,1.1fr)_minmax(18rem,0.9fr)]">
            <ol
              className="max-h-80 space-y-2 overflow-auto pr-1"
              aria-label={t("sync.historyTimeline")}
            >
              {historyState.value.revisions.map((revision) => (
                <li
                  key={revision.key}
                  className="relative border-l-2 border-line pl-4"
                >
                  <span className="absolute -left-[5px] top-[15px] size-2 rounded-full bg-accent" />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onSelect(revision.key)}
                    className={`w-full rounded-md border px-3 py-2 text-left ${
                      selectedKey === revision.key
                        ? "border-accent bg-select-fill"
                        : "border-hairline bg-surface hover:border-line"
                    }`}
                  >
                    <span className="flex flex-wrap items-center justify-between gap-2">
                      {/* 行の高さはバッジと同じにする。列が狭くてバッジが折り返しても、左の点が名前の行の真ん中に来る。 */}
                      <span className="font-mono text-xs font-semibold leading-5 text-ink">
                        {revision.revision.slice(0, 12)}
                      </span>
                      <span className={tagClass("neutral")}>
                        {t(syncHistoryRelationLabelKeys[revision.relation])}
                      </span>
                    </span>
                    <span className="mt-1 block text-xs text-ink-muted">
                      {t("sync.historyRevisionMeta", {
                        at: formatDateTime(revision.createdAt, locale),
                        count: revision.fileCount,
                        origin: revision.origin.slice(0, 8),
                      })}
                    </span>
                    <span className="mt-1 block text-sm font-medium text-ink">
                      {revision.message}
                    </span>
                    {revision.parentRevision === undefined ? null : (
                      <span className="mt-1 block font-mono text-2xs text-ink-muted">
                        {t("sync.historyParent", {
                          revision: revision.parentRevision.slice(0, 12),
                        })}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ol>

            <div className="min-w-0 rounded-inset border border-line bg-surface p-3">
              {selected === undefined ? (
                <p className={hintText}>{t("sync.historySelect")}</p>
              ) : (
                <div className="flex flex-col gap-3">
                  <div>
                    <p className="text-xs font-medium text-ink-muted">
                      {t("sync.historySelected")}
                    </p>
                    <p className="mt-1 break-all font-mono text-xs text-ink">
                      {selected.key}
                    </p>
                  </div>
                  {historyDiff === null ? (
                    <PanelState layout="line" tone={busy ? "loading" : "empty"} title={t(busy ? "sync.historyDiffLoading" : "sync.historyDiffEmpty")} />
                  ) : (
                    <SyncChangedPaths
                      paths={historyDiff}
                      className="grid gap-2 text-xs sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3"
                      t={t}
                    />
                  )}
                  <p className={hintText}>{t(direction === "both" ? "sync.historyRestoreHint.both" : "sync.historyRestoreHint")}</p>
                  <Button
                    kind="primary"
                    busy={pending.running === "restore"}
                    busyLabel={t("busy.checking")}
                    disabled={busy || direction === "push"}
                    onClick={() => void pending.start("restore", () => onPreview(selected.key))}
                    className="self-start"
                  >
                    {t("sync.historyRestorePreview")}
                  </Button>
                  {failure}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </PageSection>
  );
}
