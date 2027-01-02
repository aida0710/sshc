import { describe, expect, it } from "vitest";
import type { Translate } from "../i18n/context";
import { en } from "../i18n/messages";
import type { TransferNotice } from "./transferLedger";
import { completedText, failedText } from "./transferResultNotices";

const t: Translate = (key, values) => en[key].replace(/\{(\w+)\}/g, (_, name: string) => String(values?.[name] ?? ""));

function notice(name: string, overrides: Partial<TransferNotice> = {}): TransferNotice {
  return { id: `${name}:completed:1`, jobId: name, batchId: "batch-mirage", status: "completed", name, direction: "upload", operation: "", problem: "", ...overrides };
}

describe("the wording of transfer notices", () => {
  it("2つの接続先のあいだの移動は、1件なら移動と言い、コピーと混ざれば転送と言う", () => {
    expect(completedText(t, [notice("reports", { direction: "remote", operation: "move" })])).toBe("Move completed: reports");
    expect(completedText(t, [notice("reports", { direction: "remote", operation: "move" }), notice("logs", { direction: "remote", operation: "copy" })]))
      .toBe("2 transfers completed");
  });

  it("ローカルとの転送は、転送の一覧の行と同じく、アップロードかダウンロードと言う", () => {
    const put = notice("site.zip", { direction: "remote", operation: "put" });
    expect(completedText(t, [put])).toBe("Upload completed: site.zip");
    expect(completedText(t, [put, notice("alpha.txt")])).toBe("2 uploads completed");
    expect(completedText(t, [notice("backup.tar", { direction: "remote", operation: "get" })])).toBe("Download completed: backup.tar");
  });

  it("削除の失敗は、1件なら名前を、2件以上なら件数を、削除と言って知らせる", () => {
    const deletion = { status: "failed", direction: "remote", operation: "delete", problem: "sftp_permission_denied" } as const;
    expect(failedText(t, [notice("old.log", deletion)])).toMatch(/^Delete failed: old\.log\. Permission denied\./);
    expect(failedText(t, [notice("old.log", deletion), notice("notes.txt", deletion)])).toMatch(/^2 deletions failed\. Permission denied\./);
    expect(failedText(t, [notice("old.log", deletion), notice("alpha.txt", { status: "failed", problem: "sftp_permission_denied" })]))
      .toMatch(/^2 transfers failed\. Permission denied\./);
  });

  it("理由の違う失敗は件数だけを言い、理由は転送の一覧で読む", () => {
    const failures = [
      notice("alpha.txt", { status: "failed", problem: "sftp_permission_denied" }),
      notice("beta.txt", { status: "failed", problem: "sftp_no_space" }),
    ];
    expect(failedText(t, failures)).toBe("2 uploads failed.");
  });

  it("結果を記録できなかった転送は、種類に合った理由を言い、種類が混ざれば件数だけを言う", () => {
    const unrecorded = { status: "failed", problem: "sftp_reconciliation_required" } as const;
    const download = notice("alpha.iso", { ...unrecorded, direction: "download" });
    expect(failedText(t, [download])).toContain("The download may have finished");
    expect(failedText(t, [download, notice("beta.iso", { ...unrecorded, direction: "download" })])).toContain("The download may have finished");
    expect(failedText(t, [download, notice("gamma.txt", unrecorded)])).toBe("2 transfers failed.");
  });
});
