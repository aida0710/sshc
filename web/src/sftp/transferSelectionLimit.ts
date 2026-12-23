// sshcエンジンが一覧に置く転送の数の上限（internal/sftp の maxRetainedTransferJobs）。
export const maxTransferJobs = 200;

// TransferSelectionTooLarge は、一度に選んだ転送だけで上限を超えたことを表す。ほかの転送が終わるのを待っても
// 追加できないので、一覧がいっぱいのとき（sftp_transfer_limit）と分ける。
export class TransferSelectionTooLarge extends Error {
  constructor(readonly count: number) {
    super("sftp_transfer_selection_too_large");
  }
}

export function requireSelectionWithinLimit(count: number): void {
  if (count > maxTransferJobs) throw new TransferSelectionTooLarge(count);
}
