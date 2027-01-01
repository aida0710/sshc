import { describe, expect, it } from "vitest";
import { ApiError } from "../api/client";
import { en } from "../i18n/messages";
import type { MessageKey } from "../i18n/messages";
import { sftpProblemCode, sftpProblemText, sftpTransferProblemText } from "./sftpProblemText";

const t = (key: MessageKey) => en[key];

const copied = (problem: string) => ({ problem, direction: "remote" as const, operation: "copy" as const });

describe("sftpProblemText", () => {
  it("says an engine code in words", () => {
    expect(sftpProblemText(t, new ApiError("sftp_permission_denied", 403, null))).toBe(en["sftp.problem.permissionDenied"]);
  });

  it("says that a connection named after a fixed route cannot be opened, and where to change the name", () => {
    expect(sftpProblemText(t, new ApiError("sftp_alias_reserved", 0, null))).toBe(en["sftp.problem.aliasReserved"]);
  });

  it("tells the sshc engine's own refusal apart from the host's", () => {
    expect(sftpProblemText(t, new ApiError("sftp_local_permission_denied", 403, null))).toBe(en["sftp.problem.localPermissionDenied"]);
    expect(sftpProblemText(t, new ApiError("sftp_local_privacy_protection", 403, null))).toBe(en["sftp.problem.localPrivacyProtection"]);
    expect(sftpTransferProblemText(t, copied("sftp_local_privacy_protection"))).toBe(en["sftp.problem.localPrivacyProtection"]);
  });

  it("says a code the screen's own transfer threw in words", () => {
    expect(sftpProblemText(t, new Error("sftp_transfer_limit"))).toBe(en["sftp.problem.transferLimit"]);
  });

  it("does not pass a browser's English error sentence through to the screen", () => {
    expect(sftpProblemText(t, new TypeError("Failed to fetch"))).toBe(en["sftp.problem.failed"]);
    expect(sftpProblemText(t, new TypeError("Failed to fetch"), "sftp.problem.deleteFailed")).toBe(en["sftp.problem.deleteFailed"]);
  });
});

describe("the transfer list's problem", () => {
  it("is recorded as a code, and an unknown error as the general failure", () => {
    expect(sftpProblemCode(new ApiError("sftp_conflict", 409, null))).toBe("sftp_conflict");
    expect(sftpProblemCode(new TypeError("Failed to fetch"))).toBe("");
  });

  it("says a name collision and a full or unusable download spool in words", () => {
    expect(sftpTransferProblemText(t, copied("sftp_name_collision"))).toBe(en["sftp.problem.nameCollision"]);
    expect(sftpProblemText(t, new ApiError("sftp_spool_full", 507, null))).toBe(en["sftp.problem.spoolFull"]);
    expect(sftpProblemText(t, new ApiError("sftp_spool_unavailable", 503, null))).toBe(en["sftp.problem.spoolUnavailable"]);
  });

  it.each([
    ["a folder copied or moved into itself", "sftp_target_inside_source", "sftp.problem.targetInsideSource"],
    ["a file copied or moved onto itself", "sftp_target_is_source", "sftp.problem.targetIsSource"],
  ] as const)("says %s in its own words", (_, code, key) => {
    expect(sftpTransferProblemText(t, copied(code))).toBe(en[key]);
  });

  it.each([
    [{ direction: "download", operation: "" }, "The download may have finished, but its result was not recorded. Check the saved file."],
    [{ direction: "upload", operation: "" }, "The upload may have finished, but its result was not recorded. Check the destination."],
    [{ direction: "remote", operation: "get" }, "The download may have finished, but its result was not recorded. Check the saved file."],
    [{ direction: "remote", operation: "put" }, "The upload may have finished, but its result was not recorded. Check the destination."],
    [{ direction: "remote", operation: "delete" }, "The deletion may have finished, but its result was not recorded. Refresh the listing and check."],
    [{ direction: "remote", operation: "move" }, "The copy or move may have finished, but its result was not recorded. Check the destination."],
  ] as const)("names what may have finished when its result was not recorded: %o", (transfer, text) => {
    expect(sftpTransferProblemText(t, { ...transfer, problem: "sftp_reconciliation_required" })).toBe(text);
  });

  it("is said in words, including a VPN refusal kept as a code", () => {
    expect(sftpTransferProblemText(t, copied("transfer_interrupted"))).toBe(en["sftp.problem.transferInterrupted"]);
    expect(sftpTransferProblemText(t, copied("vpn_docker_missing"))).toBe(en["vpn.dockerMissing"]);
    expect(sftpTransferProblemText(t, copied("Failed to fetch"))).toBe(en["sftp.problem.failed"]);
  });
});
