import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sessionListPollIntervalMs } from "./sessions";
import { useConversationId } from "./useConversationId";

const readConversationId = vi.hoisted(() => vi.fn<(asked: { runTarget: string | null; sessionId: string; signal?: AbortSignal }) => Promise<string | null>>());
vi.mock("../api/terminalConversationId", () => ({ readConversationId }));

const conversation = "0f0e0d0c-1111-2222-3333-444455556666";

async function settle(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe("useConversationId", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    readConversationId.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("sshc エンジンがまだ番号を見つけていなければ、読み直して、見つかった番号を返す", async () => {
    readConversationId.mockResolvedValueOnce("").mockResolvedValue(conversation);
    const { result } = renderHook(() => useConversationId({ runTarget: null, sessionId: "mirage" }));
    await settle();
    expect(result.current).toBeNull();

    await settle(sessionListPollIntervalMs);
    expect(result.current).toBe(conversation);
  });

  it("番号を読めない sshc エンジンからは、一度で読むのをやめる", async () => {
    readConversationId.mockResolvedValue(null);
    const { result } = renderHook(() => useConversationId({ runTarget: "dunlin", sessionId: "r100" }));
    await settle();
    await settle(sessionListPollIntervalMs * 3);
    expect(result.current).toBeNull();
    expect(readConversationId).toHaveBeenCalledTimes(1);
  });
});
