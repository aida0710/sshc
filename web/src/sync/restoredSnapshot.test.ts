import { describe, expect, it } from "vitest";
import type { SyncBucketStatus, SyncHistory, SyncStatus } from "../api/sync";
import { holdsUnsentRestore } from "./restoredSnapshot";

const pastCreatedAt = "2026-12-28T02:10:00Z";
const headCreatedAt = "2027-01-02T01:30:00Z";

const history: SyncHistory = {
  checkedAt: headCreatedAt, historyTruncated: false, downloadTruncated: false, downloadedBytes: 2, skipped: 0,
  revisions: [
    { key: "snapshots/head", revision: "b".repeat(64), message: "head", createdAt: headCreatedAt, origin: "a", fileCount: 1, size: 1, relation: "head" },
    { key: "snapshots/past", revision: "a".repeat(64), message: "past", createdAt: pastCreatedAt, origin: "a", fileCount: 1, size: 1, relation: "ancestor" },
  ],
};
const bucket: SyncBucketStatus = {
  checkedAt: headCreatedAt, localIsLive: true, historyTruncated: false, history: [{ key: "snapshots/head", size: 1 }, { key: "snapshots/past", size: 1 }],
};

function lastOperation(kind: "push" | "apply", createdAt: string): SyncStatus["lastOperation"] {
  return { kind, completedAt: "2027-01-02T04:21:00Z", summary: { createdAt, fileCount: 1, sourceBytes: 1, snapshotBytes: 1 } };
}

describe("holdsUnsentRestore", () => {
  it("過去のスナップショットを復元したまま、リモートの最新が変わっていなければ、送っていない復元がある", () => {
    expect(holdsUnsentRestore({ lastOperation: lastOperation("apply", pastCreatedAt), bucket, history })).toBe(true);
  });

  it("リモートの最新を受信したか、送信したあとは、送っていない復元は無い", () => {
    expect(holdsUnsentRestore({ lastOperation: lastOperation("apply", headCreatedAt), bucket, history })).toBe(false);
    expect(holdsUnsentRestore({ lastOperation: lastOperation("push", headCreatedAt), bucket, history })).toBe(false);
    expect(holdsUnsentRestore({ lastOperation: undefined, bucket, history })).toBe(false);
  });

  // ふつうに受信したスナップショットも、ほかのマシンが次を送信すると、履歴では過去のものになる。
  it("ほかのマシンが先に送信していれば、過去のスナップショットを適用していても復元とは見なさない", () => {
    expect(holdsUnsentRestore({ lastOperation: lastOperation("apply", pastCreatedAt), bucket: { ...bucket, localIsLive: false }, history })).toBe(false);
  });

  it("履歴を読んだあとに新しいスナップショットが送られていれば、古い履歴からは判断しない", () => {
    const newer = { ...bucket, history: [{ key: "snapshots/newer", size: 1 }, ...bucket.history] };
    expect(holdsUnsentRestore({ lastOperation: lastOperation("apply", pastCreatedAt), bucket: newer, history })).toBe(false);
  });

  it("バケットの状態か履歴をまだ読めていなければ、判断しない", () => {
    expect(holdsUnsentRestore({ lastOperation: lastOperation("apply", pastCreatedAt), bucket: null, history })).toBe(false);
    expect(holdsUnsentRestore({ lastOperation: lastOperation("apply", pastCreatedAt), bucket, history: null })).toBe(false);
  });
});
