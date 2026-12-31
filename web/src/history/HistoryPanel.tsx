import { useEngineApis } from "../shell/engineApis";
import { useCallback, useEffect, useState } from "react";
import { MoreDetails } from "../ui/MoreDetails";
import { toProblem } from "../api/guards";
import { useLanguage } from "../i18n/context";
import type { Problem } from "../api/client";
import { type HistoryEntry, type PendingTransaction } from "../api/config";
import { Button, Notice } from "../ui/surface";
import { PageHeader, PageSection, PageStateFrame, SummaryStat, SummaryStats } from "../ui/page";
import { Icon } from "../ui/icons";
import { PanelState } from "../ui/PanelState";
import { formatDateTime } from "../ui/format";
import { saveProblemMessage } from "../ui/saveProblemMessage";
import { HistoryEntryRow } from "./HistoryEntryRow";
import { historyOperationLabelKey, restorableFileName, shownHistoryPaths } from "./historyLabels";
import { PendingChangeDialog } from "./PendingChangeDialog";
import { useDeletionUndone } from "../undo/useDeletionUndone";
import { useToast } from "../ui/useToast";
import { hintText, sectionHeading } from "../ui/form";

const mobileTouchTargets = "[&_button]:min-h-10 md:[&_button]:min-h-0";

export function HistoryPanel() {
  const { config: configApi } = useEngineApis();
  const { t, locale } = useLanguage();
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null);
  const [pending, setPending] = useState<PendingTransaction[]>([]);
  // What the last restore or recovery was refused for. Failing to read the history is a different thing to say: nothing
  // was attempted, so "nothing was written" would not be an answer.
  const [problem, setProblem] = useState<Problem | null>(null);
  const [readFailed, setReadFailed] = useState(false);
  // 戻した・片付けた結果はトーストで知らせる（済んだ操作の結果は、画面に出し続けない）。
  const showToast = useToast();
  const [inspected, setInspected] = useState<PendingTransaction | null>(null);

  const reload = useCallback(async () => {
    const [historyResult, overviewResult] = await Promise.allSettled([
      configApi.history(),
      configApi.overview(),
    ]);
    if (historyResult.status === "fulfilled") {
      setEntries(historyResult.value);
    } else {
      setEntries((current) => current ?? []);
    }

    if (overviewResult.status === "fulfilled") {
      setPending(overviewResult.value.pending ?? []);
    }

    setReadFailed(historyResult.status === "rejected" || overviewResult.status === "rejected");
  }, [configApi]);

  useEffect(() => {
    void reload();
  }, [reload]);
  useDeletionUndone(reload);

  async function restore(transactionId: string, path: string) {
    try {
      await configApi.restore(transactionId, path);
      showToast(t("history.restored", { path: restorableFileName(path, t) }), { tone: "success" });
      setProblem(null);
      await reload();
    } catch (error) {
      setProblem(toProblem(error));
    }
  }

  async function recover(transactionId: string, action: "complete" | "rollback") {
    try {
      await configApi.recover(transactionId, action);
      showToast(t(action === "complete" ? "history.completedTransaction" : "history.rolledBack"), { tone: "success" });
      setProblem(null);
      await reload();
    } catch (error) {
      setProblem(toProblem(error));
    }
  }

  if (entries === null) {
    return (
      <PageStateFrame title={t("history.pageTitle")} description={t("history.pageDescription")}>
        <PanelState tone="loading" title={t("history.loading")} />
      </PageStateFrame>
    );
  }

  // 同じファイルは何回変えても1件と数える。変更の数は隣に出している。
  const restorableCount = new Set(entries.flatMap((entry) => entry.restorable ?? [])).size;

  return (
    <div className={`flex flex-col gap-[22px] ${mobileTouchTargets}`}>
      <PageHeader title={t("history.pageTitle")} description={t("history.pageDescription")} />
      <SummaryStats>
        <SummaryStat label={t("history.metricChanges")} value={entries.length} />
        {pending.length === 0 ? null : <SummaryStat label={t("history.metricInterrupted")} value={pending.length} attention />}
        <SummaryStat label={t("history.metricRestorable")} value={restorableCount} />
      </SummaryStats>
      {problem === null ? null : (
        <Notice tone="danger">{saveProblemMessage(problem, t)}</Notice>
      )}
      {readFailed ? <Notice tone="danger">{t("history.readFailed")}</Notice> : null}

      {pending.length === 0 ? null : (
        <section aria-labelledby="pending-heading" className="rounded-inset bg-notice">
          <header className="flex items-center gap-2 border-b border-notice-line px-4 py-3">
            <span className="flex size-[30px] items-center justify-center rounded-md bg-card text-notice-ink">
              <Icon name="history" className="size-4" />
            </span>
            <h3 id="pending-heading" className={sectionHeading}>{t("history.interrupted")}</h3>
          </header>
          <div className="divide-y divide-notice-line">
            {pending.map((item) => (
              <article key={item.id} className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4 py-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-ink">{t(historyOperationLabelKey(item.operation, item.paths))}</p>
                  <p className={`mt-1 ${hintText}`}>
                    {t("history.interruptedDetail", {
                      operation: t(historyOperationLabelKey(item.operation, item.paths)),
                      startedAt: formatDateTime(item.startedAt, locale),
                      committed: item.committed,
                      total: item.paths.length,
                    })}
                  </p>
                  <p title={shownHistoryPaths(item.paths)} className="mt-2 truncate font-mono text-xs text-ink-muted empty:hidden">{shownHistoryPaths(item.paths)}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button kind="primary" onClick={() => setInspected(item)}>{t("history.viewChange")}</Button>
                  <Button
                    disabled={!item.canComplete}
                    onClick={() => void recover(item.id, "complete")}
                  >
                    {t("history.complete")}
                  </Button>
                  <Button onClick={() => void recover(item.id, "rollback")}>{t("history.rollBack")}</Button>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}

      <PageSection heading={t("history.completed")} headingId="history-heading" meta={String(entries.length)}>
        {entries.length === 0 ? (
          <PanelState tone="empty" title={t("history.empty")} />
        ) : (
          <ol className="divide-y divide-line">
            {entries.map((entry) => (
              <HistoryEntryRow key={entry.id} entry={entry} onRestore={(path) => void restore(entry.id, path)} />
            ))}
          </ol>
        )}
        <p className="mt-3 text-xs leading-[18px] text-ink-faint">{t("history.backupRetention")}</p>
        <MoreDetails className="mt-1">{t("history.backupRetentionMore")}</MoreDetails>
      </PageSection>
      {inspected === null ? null : (
        <PendingChangeDialog
          transaction={inspected}
          onDismiss={() => setInspected(null)}
          onRecover={(action) => {
            setInspected(null);
            void recover(inspected.id, action);
          }}
        />
      )}
    </div>
  );
}
