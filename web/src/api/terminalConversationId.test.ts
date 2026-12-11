import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiClient } from "./client";
import { readConversationId } from "./terminalConversationId";

const csrfToken = "c".repeat(43);
const conversation = "0f0e0d0c-1111-2222-3333-444455556666";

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

describe("readConversationId", () => {
  it("リモートセッションのセッションは、そのリモートセッションへ取り次ぐパスで読む", async () => {
    const fetcher = vi.fn().mockResolvedValue(jsonResponse({ id: conversation }));
    vi.stubGlobal("fetch", fetcher);

    await expect(readConversationId({ runTarget: "pelican", sessionId: "mirage" })).resolves.toBe(conversation);
    expect(fetcher).toHaveBeenCalledWith("/api/v1/engines/pelican/terminal/sessions/mirage/conversation/id", expect.any(Object));
  });

  it("sshc エンジンが番号をまだ見つけていなければ、あとで読み直せるよう空を返す", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ code: "terminal_conversation_unavailable", message: "unavailable" }, 409)));

    await expect(readConversationId({ runTarget: null, sessionId: "mirage" })).resolves.toBe("");
  });

  it("この操作の無い古い sshc エンジンからは、失敗にせず、読めなかったとだけ返す", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ code: "not_found", message: "not found" }, 404)));

    await expect(readConversationId({ runTarget: "dunlin", sessionId: "r100" })).resolves.toBeNull();
  });
});
