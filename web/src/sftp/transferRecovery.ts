import { failureCode } from "../api/client";
import { sftpProblemCode } from "./sftpProblemText";

// Publication and local save are commit points: a missing acknowledgement
// must be reconciled, never treated as another data-transfer attempt.
export class TransferPublicationUncertain extends Error {
  constructor() { super("sftp_reconciliation_required"); }
}

// sshcエンジンが、転送の状態を長く知らされずに失敗にしたときの理由（internal/sftp の sweepJobsLocked）。
export const transferInterrupted = "transfer_interrupted";

// refusedByVaultLock は、要求がVaultのロックで断られたかを判定する。断られた要求は、何も実行していない。
export function refusedByVaultLock(error: unknown): boolean {
  const code = failureCode(error);
  return code === "vault_locked" || code === "remote_engine_vault_locked";
}

// refusedAsNotAdded は、リモートセッションに追加していない接続先（追加したあとに外したものを含む）なので断られたかを判定する。
export function refusedAsNotAdded(error: unknown): boolean {
  return failureCode(error) === "remote_engine_not_added";
}

// undeliveredToEngine は、転送を持つsshcエンジンに要求が届かなかったか、中身を見ずに断られたかを判定する。届くようになって
// から送り直せる。リモートセッションに追加していない接続先には、待っても届かない。
export function undeliveredToEngine(error: unknown): boolean {
  if (error instanceof TypeError || refusedByVaultLock(error)) return true;
  const code = failureCode(error);
  return code === "server_stopping" || (code.startsWith("remote_engine_") && !refusedAsNotAdded(error));
}

export function retryableTransferFailure(error: unknown): boolean {
  if (error instanceof TransferPublicationUncertain || refusedByVaultLock(error)) return false;
  return sftpProblemCode(error) === "sftp_connection_lost" || undeliveredToEngine(error);
}

// transferFailureCode は、転送が失敗した理由として sshcエンジンに記録する code である。通信が途中で切れたことは、ブラウザが
// code の無い TypeError で、リモートセッションの取り次ぎが remote_engine_ の code で伝えるので、接続が切れたという理由にする。
export function transferFailureCode(error: unknown): string {
  if (undeliveredToEngine(error)) return "sftp_connection_lost";
  return sftpProblemCode(error) || "sftp_failed";
}

// Pause, cancel and changing the queue settings abort the same wait as I/O.
export function waitForTransferReconnect(signal: AbortSignal, delayMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new DOMException("Aborted", "AbortError")); return; }
    const aborted = () => {
      globalThis.clearTimeout(timer);
      reject(new DOMException("Aborted", "AbortError"));
    };
    const timer = globalThis.setTimeout(() => {
      signal.removeEventListener("abort", aborted);
      resolve();
    }, Math.max(0, delayMs));
    signal.addEventListener("abort", aborted, { once: true });
  });
}
