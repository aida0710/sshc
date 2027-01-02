import type { PendingRecovery, PendingTransaction } from "../api/config";
import type { Problem } from "../api/client";
import type { MessageKey } from "../i18n/messages";

// InterruptedChange は、中断した変更と、その片付け方の答えである。recovery は、片付け方を答えない古い sshc エンジンと、
// 読めなかったときは null。
export type InterruptedChange = {
  transaction: PendingTransaction;
  recovery: PendingRecovery | null;
};

export type RecoveryChoices = {
  complete: boolean;
  rollBack: boolean;
  discard: boolean;
  // stuckReason は、完了も取り消しもできないときの理由。どちらかができるときは null。
  stuckReason: MessageKey | null;
};

// 途中で止まった破棄の記録の状態（internal/storage の statusDiscarding）。
const discardingStatus = "discarding";

// recoveryFailedInside は、完了か取り消しが sshc エンジンの中で失敗したかを返す。控えが無い、対象に書けないなど、もう
// 一度押しても通らないことがある。別の sshc が書き込み中、Vault がロック中、届かないといった、待つか入力すれば通る断りは
// 含めない。
export function recoveryFailedInside(problem: Problem): boolean {
  return problem.code === "internal_error";
}

// recoveryChoices は、中断した変更に出す片付け方を決める。破棄は元に戻せないので、完了か取り消しができるあいだは出さず、
// どちらもできないときと、試して失敗したとき（failed）にだけ出す。
export function recoveryChoices({ transaction, recovery }: InterruptedChange, failed: boolean): RecoveryChoices {
  if (recovery === null) {
    return { complete: transaction.canComplete, rollBack: true, discard: false, stuckReason: null };
  }
  const { canComplete: complete, canRollback: rollBack, canDiscard } = recovery;
  const stuck = !complete && !rollBack;
  return { complete, rollBack, discard: canDiscard && (stuck || failed), stuckReason: stuck ? stuckReason(transaction, recovery) : null };
}

function stuckReason(transaction: PendingTransaction, recovery: PendingRecovery): MessageKey {
  if (transaction.status === discardingStatus) return "history.stuck.discardStopped";
  if (!recovery.canDiscard) return "history.stuck.undiscardable";
  return recovery.files.some((file) => file.state === "changed") ? "history.stuck.fileChanged" : "history.stuck.other";
}
