import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useStopRequest } from "./useStopRequest";

type Evidence = { working: boolean; lastStopMarkId: string | undefined; queued: number };
const busy: Evidence = { working: true, lastStopMarkId: undefined, queued: 0 };

function renderStopRequest(first: Evidence) {
  const onUnconfirmed = vi.fn();
  const { result, rerender } = renderHook((evidence: Evidence) => useStopRequest({ ...evidence, onUnconfirmed }), { initialProps: first });
  return { stopping: () => result.current.stopping, ask: () => act(() => result.current.noteStopAsked()), rerender, onUnconfirmed };
}

const waitTooLong = () => act(() => { vi.advanceTimersByTime(60_000); });

describe("useStopRequest", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("止める操作を送ってから作業中でなくなるまで、止めている途中とする", () => {
    const { stopping, ask, rerender, onUnconfirmed } = renderStopRequest(busy);
    expect(stopping()).toBe(false);
    ask();
    expect(stopping()).toBe(true);
    rerender({ ...busy, working: false });
    expect(stopping()).toBe(false);
    waitTooLong();
    expect(onUnconfirmed).not.toHaveBeenCalled();
  });

  it("止まったあとに次の依頼が始まっても、止めている途中には戻らない", () => {
    const { stopping, ask, rerender } = renderStopRequest(busy);
    ask();
    rerender({ ...busy, working: false });
    rerender(busy);
    expect(stopping()).toBe(false);
  });

  it.each([
    ["止めた印が増えた", { lastStopMarkId: "u9" }],
    ["順番待ちが減った", { queued: 0 }],
  ])("順番待ちがあって作業中のままでも、%sら、止まったとする", (_name, change) => {
    const waiting = { working: true, lastStopMarkId: "u1", queued: 1 };
    const { stopping, ask, rerender, onUnconfirmed } = renderStopRequest(waiting);
    ask();
    rerender({ ...waiting, ...change });
    expect(stopping()).toBe(false);
    waitTooLong();
    expect(onUnconfirmed).not.toHaveBeenCalled();
  });

  it("止まったと分からないまま時間がたつと、1回だけ知らせ、もう一度止められるようにする", () => {
    const { stopping, ask, onUnconfirmed } = renderStopRequest(busy);
    ask();
    waitTooLong();
    expect(onUnconfirmed).toHaveBeenCalledOnce();
    expect(stopping()).toBe(false);
    ask();
    expect(stopping()).toBe(true);
  });
});
