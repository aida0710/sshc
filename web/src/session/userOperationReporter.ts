// UserOperationReceiver は、ユーザーが画面を操作したという知らせを受け取る Vault である。
export type UserOperationReceiver = { reportUserOperation(): Promise<void> };

// 打鍵のたびに要求を送らないための間隔。自動ロックの最も短い設定（1分）より十分に短くする。
export const userOperationReportIntervalMs = 15_000;

export type UserOperationReporter = {
  // operated は、ユーザーが今操作したことを受け取る。
  operated(): void;
  // stop は、まだ知らせていない操作を捨てて終わる。
  stop(): void;
};

// createUserOperationReporter は、ユーザーの操作を、間隔を空けて vaultsInUse の Vault に知らせる。
export function createUserOperationReporter(vaultsInUse: () => readonly UserOperationReceiver[]): UserOperationReporter {
  const unanswered = new Set<UserOperationReceiver>();
  let intervalTimer: number | undefined;
  let operatedSinceReport = false;

  const report = () => {
    operatedSinceReport = false;
    for (const vault of vaultsInUse()) {
      // 届かない接続先へ、要求を重ねて待たせない。
      if (unanswered.has(vault)) continue;
      unanswered.add(vault);
      // 失敗しても、次の操作でまた知らせる。ロックされていれば、API のクライアントがロック画面を出す。
      void vault.reportUserOperation().catch(() => undefined).finally(() => unanswered.delete(vault));
    }
    intervalTimer = window.setTimeout(endInterval, userOperationReportIntervalMs);
  };
  // 間隔の途中の操作も、間隔の終わりに知らせる。知らせないと、最後の操作から数えるはずの時間が短くなる。
  const endInterval = () => {
    intervalTimer = undefined;
    if (operatedSinceReport) report();
  };

  return {
    operated() {
      operatedSinceReport = true;
      if (intervalTimer === undefined) report();
    },
    stop() {
      window.clearTimeout(intervalTimer);
    },
  };
}
