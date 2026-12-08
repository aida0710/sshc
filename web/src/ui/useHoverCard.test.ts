import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hoverCardCloseDelayMs, hoverCardOpenDelayMs, useHoverCard } from "./useHoverCard";

function row(key: string) {
  return { key, anchor: document.createElement("div") };
}

const r100 = row("r100");
const mirage = row("mirage");

function shownKey(result: { current: ReturnType<typeof useHoverCard> }) {
  return result.current.shown?.key ?? null;
}

function wait(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

describe("useHoverCard", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("行に置いて待つと出し、待つ前に離れると出さない", () => {
    const { result } = renderHook(() => useHoverCard());
    act(() => result.current.point(r100));
    wait(hoverCardOpenDelayMs - 1);
    expect(shownKey(result)).toBeNull();
    wait(1);
    expect(shownKey(result)).toBe("r100");

    act(() => result.current.leave());
    wait(hoverCardCloseDelayMs);
    act(() => result.current.point(mirage));
    act(() => result.current.leave());
    wait(hoverCardOpenDelayMs);
    expect(shownKey(result)).toBeNull();
  });

  it("待っているあいだから、出そうとしている行を知らせる", () => {
    const { result } = renderHook(() => useHoverCard());
    act(() => result.current.point(r100));
    expect(result.current.aimed).toBe("r100");
    expect(shownKey(result)).toBeNull();
    act(() => result.current.leave());
    expect(result.current.aimed).toBeNull();
  });

  it("出ているあいだに別の行へ移ると、待たずにその行のカードに替える", () => {
    const { result } = renderHook(() => useHoverCard());
    act(() => result.current.point(r100));
    wait(hoverCardOpenDelayMs);
    act(() => {
      result.current.leave();
      result.current.point(mirage);
    });
    expect(shownKey(result)).toBe("mirage");
    wait(hoverCardCloseDelayMs);
    expect(shownKey(result)).toBe("mirage");
  });

  it("行からカードへ移ると残し、カードを離れると少し待って閉じる", () => {
    const { result } = renderHook(() => useHoverCard());
    act(() => result.current.point(r100));
    wait(hoverCardOpenDelayMs);
    act(() => result.current.leave());
    wait(hoverCardCloseDelayMs - 1);
    act(() => result.current.keep());
    wait(hoverCardCloseDelayMs);
    expect(shownKey(result)).toBe("r100");

    act(() => result.current.leave());
    wait(hoverCardCloseDelayMs);
    expect(shownKey(result)).toBeNull();
  });

  it("行のボタンに乗るとすぐ閉じ、そこから別の行へ移っても、すぐには出さずに待つ", () => {
    const { result } = renderHook(() => useHoverCard());
    act(() => result.current.point(r100));
    wait(hoverCardOpenDelayMs);
    act(() => result.current.quiet());
    expect(shownKey(result)).toBeNull();

    act(() => {
      result.current.leave();
      result.current.point(mirage);
    });
    expect(shownKey(result)).toBeNull();
    wait(hoverCardOpenDelayMs);
    expect(shownKey(result)).toBe("mirage");
  });

  it("行を押すと閉じ、その行を離れるまで出し直さない", () => {
    const { result } = renderHook(() => useHoverCard());
    act(() => result.current.point(r100));
    wait(hoverCardOpenDelayMs);
    act(() => result.current.hold("r100"));
    expect(shownKey(result)).toBeNull();

    act(() => result.current.point(r100));
    wait(hoverCardOpenDelayMs);
    expect(shownKey(result)).toBeNull();

    act(() => {
      result.current.leave();
      result.current.point(r100);
    });
    wait(hoverCardOpenDelayMs);
    expect(shownKey(result)).toBe("r100");
  });

  it("Esc で閉じたカードは、ポインターが行を離れるまで出し直さない", () => {
    const { result } = renderHook(() => useHoverCard());
    act(() => result.current.point(r100));
    wait(hoverCardOpenDelayMs);
    act(() => result.current.dismiss());
    expect(shownKey(result)).toBeNull();
    act(() => result.current.point(r100));
    wait(hoverCardOpenDelayMs);
    expect(shownKey(result)).toBeNull();
  });

  it("行を押したあとにフォーカスが動いても、その行を離れるまで出し直さない", () => {
    const { result } = renderHook(() => useHoverCard());
    act(() => result.current.point(r100));
    wait(hoverCardOpenDelayMs);
    act(() => result.current.hold("r100"));
    act(() => result.current.blur());
    act(() => result.current.point(r100));
    wait(hoverCardOpenDelayMs);
    expect(shownKey(result)).toBeNull();
  });

  it("フォーカスで出したカードはフォーカスが外れると閉じ、ポインターで出したカードは閉じない", () => {
    const { result } = renderHook(() => useHoverCard());
    act(() => result.current.focus(r100));
    wait(hoverCardOpenDelayMs);
    expect(shownKey(result)).toBe("r100");
    act(() => result.current.blur());
    wait(hoverCardCloseDelayMs);
    expect(shownKey(result)).toBeNull();

    act(() => result.current.point(mirage));
    wait(hoverCardOpenDelayMs);
    act(() => result.current.blur());
    wait(hoverCardCloseDelayMs);
    expect(shownKey(result)).toBe("mirage");
  });
});
