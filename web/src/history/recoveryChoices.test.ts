import { describe, expect, it } from "vitest";
import type { PendingRecovery, PendingTransaction } from "../api/config";
import { recoveryChoices, recoveryFailedInside } from "./recoveryChoices";

const transaction: PendingTransaction = {
  id: "20260805T115900.000-ffff", operation: "config.file_raw", status: "staged", startedAt: "2026-08-05T11:59:00Z",
  committed: 1, paths: ["config", "conf.d/10-home.conf"], canComplete: false,
};

// stuckRecovery は、完了も取り消しもできない変更の答えを作る。states は、2つのファイルの状態。
function stuckRecovery(states: [string, string], overrides: Partial<PendingRecovery> = {}): PendingRecovery {
  return {
    id: transaction.id, canComplete: false, canRollback: false, canDiscard: true,
    files: [
      { path: "config", action: "write", state: states[0] },
      { path: "conf.d/10-home.conf", action: "write", state: states[1] },
    ],
    ...overrides,
  };
}

function reasonFor(recovery: PendingRecovery, status = "staged") {
  const reason = recoveryChoices({ transaction: { ...transaction, status }, recovery }, false).stuckReason;
  return reason === null ? null : { message: reason.message, files: reason.files.map((file) => file.path) };
}

describe("recoveryChoices", () => {
  it("読み込めないファイルがあるときは、変更されたファイルがあっても、読み込めないことを理由にする", () => {
    expect(reasonFor(stuckRecovery(["changed", "unreadable"]))).toEqual({ message: "history.stuck.unreadable", files: ["conf.d/10-home.conf"] });
  });

  it("手で変更前に戻されたファイルは、中断したあとに変更されたファイルとして挙げる", () => {
    expect(reasonFor(stuckRecovery(["reverted", "after"]))).toEqual({ message: "history.stuck.fileChanged", files: ["config"] });
  });

  it("Vaultのファイルを開けないときは、破棄もできない理由を挙げる", () => {
    const choices = recoveryChoices({ transaction, recovery: stuckRecovery(["unopenable", "before"], { canDiscard: false }) }, false);
    expect(choices.stuckReason?.message).toBe("history.stuck.vaultUnopenable");
    expect(choices.discard).toBe(false);
  });

  it("途中で止まった破棄でも、Vaultのファイルを開けなくて続けられないときは、その理由を挙げる", () => {
    const recovery = stuckRecovery(["unopenable", "before"], { canDiscard: false });
    expect(reasonFor(recovery, "discarding")?.message).toBe("history.stuck.vaultUnopenable");
  });

  it("途中で止まった破棄は、読み込めないファイルがあっても、続けられることを先に挙げる", () => {
    expect(reasonFor(stuckRecovery(["unreadable", "after"]), "discarding")?.message).toBe("history.stuck.discardStopped");
  });

  it("知らない状態が返っても、理由を出せる", () => {
    expect(reasonFor(stuckRecovery(["a state of a later release", "after"]))).toEqual({ message: "history.stuck.other", files: [] });
  });
});

describe("recoveryFailedInside", () => {
  it.each(["recovery_storage_full", "recovery_storage_permission_denied", "recovery_storage_read_only", "workspace_busy"])("%sは、直せばもう一度試せるので、破棄を勧める失敗に数えない", (code) => {
    expect(recoveryFailedInside({ code, message: "" })).toBe(false);
  });

  it("sshcエンジンの中の失敗は数える", () => {
    expect(recoveryFailedInside({ code: "internal_error", message: "" })).toBe(true);
  });
});
