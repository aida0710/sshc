import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation } from "./conversationBlocks";
import { useConversation, type ConversationNotices, type ConversationSource } from "./useConversation";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const answer = (revision: string): Conversation => ({ revision, unchanged: false, earlier: false, entries: [], queued: [] });

// noticesStandIn は、エンジンの知らせの代わりである。tell で、エンジンが知らせたことにする。
function noticesStandIn() {
  let listener: ((watched: boolean) => void) | null = null;
  const notices: ConversationNotices = {
    watch: (onChanged) => {
      listener = onChanged;
      return () => { listener = null; };
    },
  };
  return {
    notices,
    watching: () => listener !== null,
    tell: async (watched: boolean) => {
      await act(async () => {
        listener?.(watched);
        await Promise.resolve();
      });
    },
  };
}

function sourceStandIn(read: () => Promise<Conversation | null> = async () => answer("r1")) {
  const terminalSessionConversation = vi.fn(read);
  const api = { terminalSessionConversation } as unknown as ConversationSource;
  return { api, reads: terminalSessionConversation };
}

function renderConversation(source: ReturnType<typeof sourceStandIn>, engine: ReturnType<typeof noticesStandIn>) {
  return renderHook(() => useConversation({ api: source.api, sessionId: "s1", claudeCodeReported: true, shown: true, notices: engine.notices }));
}

describe("useConversation", () => {
  it("エンジンが記録を見ていると知らせたら、間隔で聞き直すのをやめ、知らせが来たときだけ読み直す", async () => {
    const source = sourceStandIn();
    const engine = noticesStandIn();
    renderConversation(source, engine);
    expect(engine.watching()).toBe(true);
    await engine.tell(true);
    const afterNotice = source.reads.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(source.reads).toHaveBeenCalledTimes(afterNotice);
    await engine.tell(true);
    expect(source.reads).toHaveBeenCalledTimes(afterNotice + 1);
  });

  it("エンジンが記録を見ていないあいだは、間隔で聞き直す", async () => {
    const source = sourceStandIn();
    const engine = noticesStandIn();
    renderConversation(source, engine);
    await engine.tell(false);
    const afterNotice = source.reads.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
    expect(source.reads.mock.calls.length).toBeGreaterThanOrEqual(afterNotice + 2);
  });

  it("ページが隠れているあいだは知らせを頼まず、見えたら頼み直して読み直す", async () => {
    let visibility: DocumentVisibilityState = "visible";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
    const source = sourceStandIn();
    const engine = noticesStandIn();
    renderConversation(source, engine);
    await engine.tell(true);
    expect(engine.watching()).toBe(true);
    visibility = "hidden";
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(engine.watching()).toBe(false);
    visibility = "visible";
    act(() => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(engine.watching()).toBe(true);
    const beforeNotice = source.reads.mock.calls.length;
    await engine.tell(true);
    expect(source.reads).toHaveBeenCalledTimes(beforeNotice + 1);
  });

  it("読んでいるあいだに来た知らせは、読み終えてから1度だけ読み直す", async () => {
    const pending: ((conversation: Conversation) => void)[] = [];
    const source = sourceStandIn(() => new Promise<Conversation>((resolve) => { pending.push(resolve); }));
    const engine = noticesStandIn();
    renderConversation(source, engine);
    // 最初の聞き直しを済ませてから、知らせで読み始める。
    await act(async () => { pending.shift()?.(answer("r1")); await Promise.resolve(); });
    await engine.tell(true);
    const reading = source.reads.mock.calls.length;
    await engine.tell(true);
    await engine.tell(true);
    expect(source.reads).toHaveBeenCalledTimes(reading);
    await act(async () => { pending.shift()?.(answer("r2")); await Promise.resolve(); });
    expect(source.reads).toHaveBeenCalledTimes(reading + 1);
  });
});
