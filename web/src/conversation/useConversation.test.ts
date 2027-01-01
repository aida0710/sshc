import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Conversation, ConversationEntry } from "./conversationBlocks";
import { useConversation, type ConversationNotices, type ConversationSource } from "./useConversation";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const answer = (revision: string, more: Partial<Conversation> = {}): Conversation => ({ revision, unchanged: false, earlier: false, entries: [], queued: [], ...more });
const said = (...ids: string[]): ConversationEntry[] => ids.map((id) => ({ id, kind: "prompt", text: id }));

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

function sourceStandIn(read: ConversationSource["terminalSessionConversation"] = async () => answer("r1")) {
  const terminalSessionConversation = vi.fn(read);
  const api = { terminalSessionConversation } as unknown as ConversationSource;
  return { api, reads: terminalSessionConversation };
}

// settled は、答えを受け取ったあとの読み足しと描画が済むまで進める。
const settled = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });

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

  it("長い行の後ろに返事が届き、返事だけが答えられても、持っている会話につながる", async () => {
    let newest = answer("r1", { entries: said("u1", "a1", "pictured") });
    const source = sourceStandIn(async (_id, asked) => asked?.before === undefined ? newest : answer("r2", { entries: said("a1", "pictured") }));
    const engine = noticesStandIn();
    const { result } = renderConversation(source, engine);
    await engine.tell(true);
    await settled();
    newest = answer("r2", { earlier: true, cursor: "5600000", entries: said("a2") });
    await engine.tell(true);
    await settled();
    expect(source.reads).toHaveBeenLastCalledWith("s1", { before: "5600000" });
    expect(result.current.history?.entries.map((entry) => entry.id)).toEqual(["u1", "a1", "pictured", "a2"]);
  });

  it("持っている会話との間の部分を読めなくても、届いた返事は表示する", async () => {
    let newest = answer("r1", { entries: said("u1", "pictured") });
    const source = sourceStandIn(async (_id, asked) => {
      if (asked?.before !== undefined) throw new Error("timed out");
      return newest;
    });
    const engine = noticesStandIn();
    const { result } = renderConversation(source, engine);
    await engine.tell(true);
    await settled();
    newest = answer("r2", { earlier: true, cursor: "5600000", entries: said("a2") });
    await engine.tell(true);
    await settled();
    expect(result.current.history).toMatchObject({ entries: said("a2"), earlier: true, cursor: "5600000" });
  });

  it("別の会話に替わったら、前の部分を1度だけ読み、新しい会話だけにする", async () => {
    let newest = answer("r1", { entries: said("u1", "a1") });
    const source = sourceStandIn(async (_id, asked) => asked?.before === undefined ? newest : answer("r2", { earlier: true, cursor: "4096", entries: said("x1") }));
    const engine = noticesStandIn();
    const { result } = renderConversation(source, engine);
    await engine.tell(true);
    await settled();
    newest = answer("r2", { earlier: true, cursor: "8192", entries: said("x2") });
    const beforeNotice = source.reads.mock.calls.length;
    await engine.tell(true);
    await settled();
    expect(source.reads).toHaveBeenCalledTimes(beforeNotice + 2);
    expect(result.current.history).toMatchObject({ entries: said("x1", "x2"), earlier: true, cursor: "4096" });
  });
});
