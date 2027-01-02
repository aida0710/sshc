import { useState } from "react";
import type { HistoryEntry } from "../api/config";
import type { Problem } from "../api/client";
import { toProblem } from "../api/guards";
import { useTranslate } from "../i18n/context";
import { useEngineApis } from "../shell/engineApis";
import { sectionHeading } from "../ui/form";
import { Icon } from "../ui/icons";
import { Notice } from "../ui/surface";
import { useToast } from "../ui/useToast";
import { DiscardChangeDialog } from "./DiscardChangeDialog";
import { InterruptedChangeRow } from "./InterruptedChangeRow";
import { leftoverTemporaryFiles } from "./leftoverTemporaryFiles";
import { PendingChangeDialog } from "./PendingChangeDialog";
import { recoveryChoices, recoveryFailedInside, type InterruptedChange } from "./recoveryChoices";

type InterruptedChangesProps = {
  changes: readonly InterruptedChange[];
  // onChecked は、読み直した片付け方を一覧に戻す。
  onChecked: (change: InterruptedChange) => void;
  // onReload は、履歴と中断した変更を読み直し、履歴を返す。
  onReload: () => Promise<readonly HistoryEntry[]>;
  // onProblem は、片付けられなかった理由を画面の上に出す。null は、前の理由を消す。
  onProblem: (problem: Problem | null) => void;
};

// InterruptedChanges は、中断した変更の節。完了・取り消し・記録の破棄と、その前に見せるダイアログを受け持つ。
export function InterruptedChanges({ changes, onChecked, onReload, onProblem }: InterruptedChangesProps) {
  const { config: configApi } = useEngineApis();
  const t = useTranslate();
  // 片付けた結果はトーストで知らせる（済んだ操作の結果は、画面に出し続けない）。
  const showToast = useToast();
  // 完了か取り消しを試して、sshc エンジンの中で失敗した変更の ID。
  const [failedRecoveries, setFailedRecoveries] = useState<ReadonlySet<string>>(new Set());
  const [inspected, setInspected] = useState<InterruptedChange | null>(null);
  const [checking, setChecking] = useState<string | null>(null);
  const [discarding, setDiscarding] = useState<InterruptedChange | null>(null);
  // 消せたかを確かめられなかった一時ファイル。秘密鍵の中身が残っていることがあるので、閉じるまで出しておく。
  const [leftovers, setLeftovers] = useState<readonly string[]>([]);

  const choicesFor = (change: InterruptedChange) => recoveryChoices(change, failedRecoveries.has(change.transaction.id));

  async function recover(transactionId: string, action: "complete" | "rollback") {
    try {
      await configApi.recover(transactionId, action);
      showToast(t(action === "complete" ? "history.completedTransaction" : "history.rolledBack"), { tone: "success" });
      onProblem(null);
    } catch (error) {
      const refusal = toProblem(error);
      onProblem(refusal);
      if (recoveryFailedInside(refusal)) setFailedRecoveries((failed) => new Set(failed).add(transactionId));
    }
    // 断られたときも読み直す。表示したあとに、ファイルの状態が変わっていることがある。
    await onReload();
  }

  // confirmDiscard は、片付け方を読み直してから、破棄の確認を開く。一覧を出したあとにファイルを元に戻して、取り消せるように
  // なっていれば、確認を開かずに取り消しと完了を出す。
  async function confirmDiscard({ transaction }: InterruptedChange) {
    setChecking(transaction.id);
    try {
      const current = { transaction, recovery: await configApi.pendingRecovery(transaction.id) };
      onChecked(current);
      const choices = choicesFor(current);
      if (choices.discard) setDiscarding(current);
      else if (choices.complete || choices.rollBack) showToast(t("history.recoverableAgain"));
    } catch (error) {
      onProblem(toProblem(error));
      await onReload();
    } finally {
      setChecking(null);
    }
  }

  async function discard(transactionId: string) {
    try {
      await configApi.discardPending(transactionId);
    } catch (error) {
      // 途中まで進んで失敗した破棄は、もう取り消しも完了もできない。理由は確認のダイアログが出す。
      await onReload();
      throw error;
    }
    setDiscarding(null);
    onProblem(null);
    setLeftovers(leftoverTemporaryFiles(await onReload(), transactionId));
    showToast(t("history.discard.done"), { tone: "success" });
  }

  return (
    <>
      {leftovers.length === 0 ? null : (
        <Notice tone="notice" onDismiss={() => setLeftovers([])}>
          <p>{t("history.discard.leftovers")}</p>
          <ul className="mt-1 font-mono text-xs [overflow-wrap:anywhere]">
            {leftovers.map((path) => <li key={path}>{path}</li>)}
          </ul>
        </Notice>
      )}
      {changes.length === 0 ? null : (
        <section aria-labelledby="pending-heading" className="rounded-inset bg-notice">
          <header className="flex items-center gap-2 border-b border-notice-line px-4 py-3">
            <span className="flex size-[30px] items-center justify-center rounded-md bg-card text-notice-ink">
              <Icon name="history" className="size-4" />
            </span>
            <h3 id="pending-heading" className={sectionHeading}>{t("history.interrupted")}</h3>
          </header>
          <div className="divide-y divide-notice-line">
            {changes.map((change) => (
              <InterruptedChangeRow
                key={change.transaction.id}
                change={change}
                failed={failedRecoveries.has(change.transaction.id)}
                checking={checking === change.transaction.id}
                onInspect={() => setInspected(change)}
                onRecover={(action) => void recover(change.transaction.id, action)}
                onDiscard={() => void confirmDiscard(change)}
              />
            ))}
          </div>
        </section>
      )}
      {inspected === null ? null : (
        <PendingChangeDialog
          transaction={inspected.transaction}
          choices={choicesFor(inspected)}
          onDismiss={() => setInspected(null)}
          onRecover={(action) => {
            setInspected(null);
            void recover(inspected.transaction.id, action);
          }}
        />
      )}
      {discarding === null ? null : (
        <DiscardChangeDialog
          files={discarding.recovery?.files ?? []}
          onDiscard={() => discard(discarding.transaction.id)}
          onDismiss={() => setDiscarding(null)}
        />
      )}
    </>
  );
}
