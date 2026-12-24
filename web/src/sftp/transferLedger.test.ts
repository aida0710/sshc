import { describe, expect, it, vi } from "vitest";

vi.mock("../android/native", () => ({ notifyAndroidTransfer: vi.fn() }));

const { TransferLedger } = await import("./transferLedger");
type Job = Parameters<InstanceType<typeof TransferLedger>["replaceServer"]>[0];

function job(status: Job["status"]): Job {
  return {
    id: "alpha", batchId: "batch-pelican", batchName: "alpha.txt", batchKind: "file", alias: "pelican", sourceAlias: "", sourcePath: "",
    operation: "", direction: "upload", kind: "file", name: "alpha.txt", remotePath: "/srv/alpha.txt", totalBytes: 100, transferredBytes: 100,
    bytesPerSecond: 0, remainingSeconds: -1, status, allowedActions: [], attempt: 1, reconnectAttempt: 0,
    reconnectAt: "", problem: "", lastModified: 0, expectedRevision: "", sourceFingerprint: "", overwrite: false,
    downloadRevision: "", downloadParts: [], createdAt: "", updatedAt: "",
  };
}

describe("the notices of the transfers this page finished", () => {
  it("送り終えた直後の一覧がまだ転送中と言っていても、あとで完了と分かったときに知らせる", () => {
    const ledger = new TransferLedger();
    ledger.replaceServer(job("running"));

    ledger.notifyWhenFinished("alpha");
    expect(ledger.noticeSnapshot()).toEqual([]);

    ledger.replaceServer(job("completed"));
    expect(ledger.noticeSnapshot().map((notice) => notice.id)).toEqual(["alpha:completed:1"]);
  });

  it("すでに完了と分かっていれば、すぐに知らせ、同じ回を2度は知らせない", () => {
    const ledger = new TransferLedger();
    ledger.replaceServer(job("completed"));

    ledger.notifyWhenFinished("alpha");
    ledger.replaceServer(job("completed"));
    expect(ledger.noticeSnapshot().map((notice) => notice.id)).toEqual(["alpha:completed:1"]);
  });

  it("待っているあいだに取り消された転送は、知らせない", () => {
    const ledger = new TransferLedger();
    ledger.replaceServer(job("running"));

    ledger.notifyWhenFinished("alpha");
    ledger.replaceServer(job("cancelled"));
    ledger.replaceServer({ ...job("completed"), attempt: 2 });
    expect(ledger.noticeSnapshot()).toEqual([]);
  });
});

describe("a download this page has received and is saving", () => {
  it("受け取った量はそのままにし、直前の速度と残り時間は出さない", () => {
    const ledger = new TransferLedger();
    ledger.replaceServer({ ...job("running"), direction: "download", transferredBytes: 0 });
    ledger.setReceivedProgress("alpha", { transferredBytes: 100, totalBytes: 100, bytesPerSecond: 4096, remainingSeconds: 0 });
    expect(ledger.snapshot()[0]).toMatchObject({ transferredBytes: 100, bytesPerSecond: 4096 });

    ledger.setStage("alpha", "saving");
    expect(ledger.snapshot()[0]).toMatchObject({ transferredBytes: 100, bytesPerSecond: 0, remainingSeconds: -1 });
  });
});
