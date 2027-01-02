import type { PendingFileState, PendingRecovery, PendingTransaction } from "../api/config";
import type { Problem } from "../api/client";
import type { MessageKey } from "../i18n/messages";

// InterruptedChange は、中断した変更と、その片付け方の答えである。recovery は、片付け方を答えない古い sshc エンジンと、
// 読めなかったときは null。
export type InterruptedChange = {
  transaction: PendingTransaction;
  recovery: PendingRecovery | null;
};

// StuckReason は、完了も取り消しもできない理由の文と、その文に名前を入れるファイルである。
export type StuckReason = {
  message: MessageKey;
  files: readonly PendingFileState[];
};

export type RecoveryChoices = {
  complete: boolean;
  rollBack: boolean;
  discard: boolean;
  // stuckReason は、完了か取り消しのどちらかができるときは null。
  stuckReason: StuckReason | null;
};

// 途中で止まった破棄の記録の状態（internal/storage の statusDiscarding）。
const discardingStatus = "discarding";

// recoveryFailedInside は、完了か取り消しが sshc エンジンの中で失敗したかを返す。控えが無いなど、もう一度押しても通らない
// ことがある。空き容量、権限、別の sshc が書き込み中、Vault がロック中、届かないといった、直すか待てば通る断りは別の code で
// 返るので、含めない。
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

// stuckReason は、直せば片付けられる理由を、破棄につながる理由より先に選ぶ。
function stuckReason(transaction: PendingTransaction, recovery: PendingRecovery): StuckReason {
  const filesIn = (...states: string[]) => recovery.files.filter((file) => states.includes(file.state));
  // 途中で止まった破棄は、もう取り消しも完了もできない。続けられるなら、ほかの理由を直しても変わらない。
  if (transaction.status === discardingStatus && recovery.canDiscard) return { message: "history.stuck.discardStopped", files: [] };
  const unreadable = filesIn("unreadable");
  if (unreadable.length > 0) return { message: "history.stuck.unreadable", files: unreadable };
  if (filesIn("unopenable").length > 0) return { message: "history.stuck.vaultUnopenable", files: [] };
  if (!recovery.canDiscard) return { message: "history.stuck.undiscardable", files: [] };
  const changed = filesIn("changed", "reverted");
  if (changed.length > 0) return { message: "history.stuck.fileChanged", files: changed };
  return { message: "history.stuck.other", files: [] };
}
