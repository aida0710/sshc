import { describe, expect, it, vi } from "vitest";
import { createConversationWatch } from "./conversationWatch";
import type { TerminalStream } from "./stream";

function streamStandIn() {
  return { watchConversation: vi.fn() } as unknown as TerminalStream & { watchConversation: ReturnType<typeof vi.fn> };
}

describe("createConversationWatch", () => {
  it("見ているあいだに付け直したストリームでも、知らせを頼み直す", () => {
    let current = streamStandIn();
    const watch = createConversationWatch(() => current);
    const onChanged = vi.fn();
    watch.watch(onChanged);
    expect(current.watchConversation).toHaveBeenCalledWith(true);

    current = streamStandIn();
    watch.attached();
    expect(current.watchConversation).toHaveBeenCalledWith(true);
  });

  it("見ていなければ、付け直したストリームに頼まない", () => {
    let current = streamStandIn();
    const watch = createConversationWatch(() => current);
    const stop = watch.watch(vi.fn());
    stop();
    expect(current.watchConversation).toHaveBeenLastCalledWith(false);

    current = streamStandIn();
    watch.attached();
    expect(current.watchConversation).not.toHaveBeenCalled();
  });

  it("ストリームが切れたら、付け直すまで知らせは来ないので、見ていないと伝える", () => {
    const watch = createConversationWatch(() => null);
    const onChanged = vi.fn();
    watch.watch(onChanged);
    watch.received(true);
    watch.closed();
    expect(onChanged.mock.calls).toEqual([[true], [false]]);
  });
});
