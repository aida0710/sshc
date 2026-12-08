import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "./client";
import { readProgramStatusRecords } from "./terminalProgramStatuses";

const csrfToken = "c".repeat(43);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

beforeEach(() => {
  apiClient.setCSRF(csrfToken);
});

afterEach(() => {
  apiClient.clear();
  vi.unstubAllGlobals();
});

describe("readProgramStatusRecords", () => {
  it("リモートセッションのセッションは、そのリモートセッションへ取り次ぐパスで読む", async () => {
    const record = { id: "main/explore", status: { state: "working", version: 2, changedAt: "2026-12-08T09:00:00Z" } };
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({ records: [record] }));
    vi.stubGlobal("fetch", fetcher);

    await expect(readProgramStatusRecords({ runTarget: "pelican", sessionId: "mirage" })).resolves.toEqual([record]);
    expect(fetcher).toHaveBeenCalledWith("/api/v1/engines/pelican/terminal/sessions/mirage/program-statuses", expect.any(Object));
  });

  it("この操作の無い古い sshc エンジンからは、失敗にせず、読めなかったとだけ返す", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ code: "not_found", message: "not found" }, 404)));

    await expect(readProgramStatusRecords({ runTarget: "dunlin", sessionId: "r100" })).resolves.toBeNull();
  });
});
