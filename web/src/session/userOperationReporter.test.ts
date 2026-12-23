import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createUserOperationReporter, userOperationReportIntervalMs } from "./userOperationReporter";

const vaultThatAnswers = () => ({ reportUserOperation: vi.fn(async () => undefined) });
const advance = (milliseconds: number) => vi.advanceTimersByTimeAsync(milliseconds);

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("createUserOperationReporter", () => {
  it("says nothing until the user operates the screen, and tells the Vault at once when they do", async () => {
    const vault = vaultThatAnswers();
    const reporter = createUserOperationReporter(() => [vault]);
    await advance(userOperationReportIntervalMs * 100);
    expect(vault.reportUserOperation).not.toHaveBeenCalled();
    reporter.operated();
    expect(vault.reportUserOperation).toHaveBeenCalledTimes(1);
  });

  it("sends once per interval while typing, and once more for what was typed after the last report", async () => {
    const vault = vaultThatAnswers();
    const reporter = createUserOperationReporter(() => [vault]);
    for (let key = 0; key < 10; key += 1) reporter.operated();
    expect(vault.reportUserOperation).toHaveBeenCalledTimes(1);
    await advance(userOperationReportIntervalMs);
    expect(vault.reportUserOperation).toHaveBeenCalledTimes(2);
    await advance(userOperationReportIntervalMs * 10);
    expect(vault.reportUserOperation).toHaveBeenCalledTimes(2);
  });

  it("tells every Vault in use, and sends no further request to one that has not answered", async () => {
    const thisMachine = vaultThatAnswers();
    const remote = { reportUserOperation: vi.fn(() => new Promise<void>(() => undefined)) };
    const reporter = createUserOperationReporter(() => [remote, thisMachine]);
    reporter.operated();
    await advance(userOperationReportIntervalMs);
    reporter.operated();
    expect(thisMachine.reportUserOperation).toHaveBeenCalledTimes(2);
    expect(remote.reportUserOperation).toHaveBeenCalledTimes(1);
  });

  it("goes on reporting after a report failed", async () => {
    const vault = { reportUserOperation: vi.fn(() => Promise.reject(new Error("unreachable"))) };
    const reporter = createUserOperationReporter(() => [vault]);
    reporter.operated();
    await advance(userOperationReportIntervalMs);
    reporter.operated();
    expect(vault.reportUserOperation).toHaveBeenCalledTimes(2);
  });

  it("drops an operation not yet reported when it stops", async () => {
    const vault = vaultThatAnswers();
    const reporter = createUserOperationReporter(() => [vault]);
    reporter.operated();
    reporter.operated();
    reporter.stop();
    await advance(userOperationReportIntervalMs * 2);
    expect(vault.reportUserOperation).toHaveBeenCalledTimes(1);
  });
});
