import { useLanguage } from "../i18n/context";
import { hintText } from "../ui/form";
import { formatDateTime } from "../ui/format";
import { Button } from "../ui/surface";
import { historyOperationLabelKey, shownHistoryPaths } from "./historyLabels";
import { recoveryChoices, type InterruptedChange } from "./recoveryChoices";

type InterruptedChangeRowProps = {
  change: InterruptedChange;
  // failed は、この変更の完了か取り消しを試して、sshc エンジンの中で失敗したこと。
  failed: boolean;
  onInspect: () => void;
  onRecover: (action: "complete" | "rollback") => void;
  onDiscard: () => void;
};

// InterruptedChangeRow は、中断した変更1件の行。完了も取り消しもできない変更には、その理由と、記録の破棄だけを出す。
export function InterruptedChangeRow({ change, failed, onInspect, onRecover, onDiscard }: InterruptedChangeRowProps) {
  const { t, locale } = useLanguage();
  const { transaction } = change;
  const choices = recoveryChoices(change, failed);
  const operation = t(historyOperationLabelKey(transaction.operation, transaction.paths));
  return (
    <article className="grid grid-cols-[minmax(0,1fr)] gap-4 px-4 py-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
      <div className="min-w-0">
        <p className="text-sm font-medium text-ink">{operation}</p>
        <p className={`mt-1 ${hintText}`}>
          {t("history.interruptedDetail", {
            operation,
            startedAt: formatDateTime(transaction.startedAt, locale),
            committed: transaction.committed,
            total: transaction.paths.length,
          })}
        </p>
        <p title={shownHistoryPaths(transaction.paths)} className="mt-2 truncate font-mono text-xs text-ink-muted empty:hidden">{shownHistoryPaths(transaction.paths)}</p>
        {choices.stuckReason === null ? null : <p className="mt-2 text-sm text-ink">{t(choices.stuckReason)}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        {choices.stuckReason !== null ? null : (
          <>
            <Button kind="primary" onClick={onInspect}>{t("history.viewChange")}</Button>
            <Button disabled={!choices.complete} onClick={() => onRecover("complete")}>{t("history.complete")}</Button>
            <Button disabled={!choices.rollBack} onClick={() => onRecover("rollback")}>{t("history.rollBack")}</Button>
          </>
        )}
        {choices.discard ? <Button onClick={onDiscard}>{t("history.discard.action")}</Button> : null}
      </div>
    </article>
  );
}
