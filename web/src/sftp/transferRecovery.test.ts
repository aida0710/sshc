import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import { retryableTransferFailure, transferFailureCode, TransferPublicationUncertain, undeliveredToEngine, waitForTransferReconnect } from "./transferRecovery";

describe("transfer recovery", () => {
  it("retries only connection failures and stops on refusals or uncertain publication", () => {
    expect(retryableTransferFailure(new ApiError("sftp_connection_lost", 502, null))).toBe(true);
    for (const code of ["sftp_conflict", "sftp_permission_denied", "sftp_failed", "vault_locked"]) {
      expect(retryableTransferFailure(new ApiError(code, 409, null))).toBe(false);
    }
    expect(retryableTransferFailure(new ApiError("remote_engine_unreachable", 502, null))).toBe(true);
    expect(retryableTransferFailure(new TransferPublicationUncertain())).toBe(false);
    expect(retryableTransferFailure(new DOMException("Stopped", "AbortError"))).toBe(false);
  });

  it("tells the requests that never reached the engine from its refusals", () => {
    for (const code of ["vault_locked", "remote_engine_vault_locked", "remote_engine_unreachable", "remote_engine_connect_failed", "server_stopping"]) {
      expect(undeliveredToEngine(new ApiError(code, 502, null))).toBe(true);
    }
    expect(undeliveredToEngine(new TypeError("Failed to fetch"))).toBe(true);
    // 外した接続先には、待っても届かない。
    for (const code of ["remote_engine_not_added", "sftp_transfer_state", "sftp_connection_lost"]) {
      expect(undeliveredToEngine(new ApiError(code, 409, null))).toBe(false);
    }
  });

  it("records a cut connection by one name, whatever carried the transfer", () => {
    expect(transferFailureCode(new TypeError("network error"))).toBe("sftp_connection_lost");
    expect(transferFailureCode(new ApiError("remote_engine_unreachable", 502, null))).toBe("sftp_connection_lost");
    expect(transferFailureCode(new ApiError("sftp_permission_denied", 403, null))).toBe("sftp_permission_denied");
  });

  it("cancels a reconnect wait immediately and releases its timer", async () => {
    vi.useFakeTimers();
    try {
      const controller = new AbortController();
      const waiting = waitForTransferReconnect(controller.signal, 30000);
      const stopped = expect(waiting).rejects.toMatchObject({ name: "AbortError" });
      controller.abort();
      await stopped;
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });
});
