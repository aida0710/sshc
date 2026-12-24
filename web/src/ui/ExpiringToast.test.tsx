import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExpiringToast, toastVisibleMs } from "./ExpiringToast";

// 知らせの枠。jsdom は配置を計算しないので、決まった位置にあることにする。
const frame = { left: 100, right: 300, top: 400, bottom: 440 };

function moveMouseTo(x: number, y: number) {
  act(() => {
    window.dispatchEvent(new PointerEvent("pointermove", { pointerType: "mouse", clientX: x, clientY: y }));
  });
}

describe("ExpiringToast", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ ...frame, x: frame.left, y: frame.top, width: 200, height: 40, toJSON: () => ({}) });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("読める長さだけ出してから、消すように伝える", () => {
    const expire = vi.fn();
    render(<ExpiringToast turn="copied" onExpire={expire}>Copied.</ExpiringToast>);

    act(() => { vi.advanceTimersByTime(toastVisibleMs - 1); });
    expect(expire).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(expire).toHaveBeenCalledTimes(1);
  });

  it("マウスを載せているあいだは消さず、離すと最初から数える", () => {
    const expire = vi.fn();
    render(<ExpiringToast turn="copied" onExpire={expire}>Copied.</ExpiringToast>);
    act(() => { vi.advanceTimersByTime(toastVisibleMs - 100); });

    moveMouseTo(200, 420);
    act(() => { vi.advanceTimersByTime(toastVisibleMs * 4); });
    expect(expire).not.toHaveBeenCalled();
    // 載せているあいだ、残り時間の帯も止まる。
    expect(screen.getByText("Copied.").querySelector("[data-notice-countdown]")).toHaveAttribute("data-notice-countdown", "paused");

    moveMouseTo(50, 420);
    act(() => { vi.advanceTimersByTime(toastVisibleMs - 1); });
    expect(expire).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(expire).toHaveBeenCalledTimes(1);
  });

  it("文が替わると、消すまでの時間を最初から数える", () => {
    const expire = vi.fn();
    const { rerender } = render(<ExpiringToast turn="first" onExpire={expire}>First.</ExpiringToast>);
    act(() => { vi.advanceTimersByTime(toastVisibleMs - 100); });

    rerender(<ExpiringToast turn="second" onExpire={expire}>Second.</ExpiringToast>);
    act(() => { vi.advanceTimersByTime(toastVisibleMs - 1); });
    expect(expire).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(expire).toHaveBeenCalledTimes(1);
  });
});
