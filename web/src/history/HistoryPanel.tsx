import { useEngineApis } from "../shell/engineApis";
import { useCallback, useEffect, useState } from "react";
import { MoreDetails } from "../ui/MoreDetails";
import { toProblem } from "../api/guards";
import { useLanguage } from "../i18n/context";
import type { Problem } from "../api/client";
import type { ConfigApi, HistoryEntry, PendingTransaction } from "../api/config";
import { Notice } from "../ui/surface";
import { PageHeader, PageSection, PageStateFrame, SummaryStat, SummaryStats } from "../ui/page";
import { PanelState } from "../ui/PanelState";
import { saveProblemMessage } from "../ui/saveProblemMessage";
import { HistoryEntryRow } from "./HistoryEntryRow";
import { restorableFileName } from "./historyLabels";
import { InterruptedChanges } from "./InterruptedChanges";
import type { InterruptedChange } from "./recoveryChoices";
import { useDeletionUndone } from "../undo/useDeletionUndone";
import { useToast } from "../ui/useToast";

const mobileTouchTargets = "[&_button]:min-h-10 md:[&_button]:min-h-0";

// withRecovery は、中断した変更のそれぞれに、どう片付けられるかの答えを付ける。答えを先に読むのは、押せない［取り消す］を
// 出してから引っ込めないためである。
function withRecovery(configApi: ConfigApi, pending: readonly PendingTransaction[]): Promise<InterruptedChange[]> {
  return Promise.all(pending.map(async (transaction) => ({
    transaction,
    recovery: await configApi.pendingRecovery(transaction.id).catch(() => null),
  })));
}

export function HistoryPanel() {
  const { config: configApi } = useEngineApis();
  const { t } = useLanguage();
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null);
  const [interrupted, setInterrupted] = useState<InterruptedChange[]>([]);
  // What the last restore or recovery was refused for. Failing to read the history is a different thing to say: nothing
  // was attempted, so "nothing was written" would not be an answer.
  const [problem, setProblem] = useState<Problem | null>(null);
  const [readFailed, setReadFailed] = useState(false);
  // 戻した結果はトーストで知らせる（済んだ操作の結果は、画面に出し続けない）。
  const showToast = useToast();

  const reload = useCallback(async (): Promise<readonly HistoryEntry[]> => {
    const [historyResult, overviewResult] = await Promise.allSettled([
      configApi.history(),
      configApi.overview(),
    ]);
    if (historyResult.status === "fulfilled") {
      setEntries(historyResult.value);
    } else {
      setEntries((current) => current ?? []);
    }

    setReadFailed(historyResult.status === "rejected" || overviewResult.status === "rejected");

    if (overviewResult.status === "fulfilled") {
      setInterrupted(await withRecovery(configApi, overviewResult.value.pending ?? []));
    }
    return historyResult.status === "fulfilled" ? historyResult.value : [];
  }, [configApi]);

  useEffect(() => {
    void reload();
  }, [reload]);
  const reloadAfterUndo = useCallback(async () => {
    await reload();
  }, [reload]);
  useDeletionUndone(reloadAfterUndo);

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
        {interrupted.length === 0 ? null : <SummaryStat label={t("history.metricInterrupted")} value={interrupted.length} attention />}
        <SummaryStat label={t("history.metricRestorable")} value={restorableCount} />
      </SummaryStats>
      {problem === null ? null : (
        <Notice tone="danger">{saveProblemMessage(problem, t)}</Notice>
      )}
      {readFailed ? <Notice tone="danger">{t("history.readFailed")}</Notice> : null}

      <InterruptedChanges
        changes={interrupted}
        onChecked={(checked) => setInterrupted((changes) => changes.map((change) => (change.transaction.id === checked.transaction.id ? checked : change)))}
        onReload={reload}
        onProblem={setProblem}
      />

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
    </div>
  );
}
