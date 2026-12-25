import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FloatNotice } from "./FloatNotice";
import { FloatNoticeAction } from "./FloatNoticeAction";
import { FloatNoticePlacementContext, type FloatNoticePlacement } from "./floatNoticePlacement";
import { SwipeAwayContext } from "./swipeAwayContext";

const visibleMs = 2_000;

// 知らせの枠。jsdom は配置を計算しないので、決まった位置にあることにする。
const frame = { left: 100, right: 300, top: 400, bottom: 440 };

function moveMouseTo(x: number, y: number) {
  act(() => {
    window.dispatchEvent(new PointerEvent("pointermove", { pointerType: "mouse", clientX: x, clientY: y }));
  });
}

function setPageHidden(hidden: boolean) {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });
  document.dispatchEvent(new Event("visibilitychange"));
}

const waitFor = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ ...frame, x: frame.left, y: frame.top, width: 200, height: 40, toJSON: () => ({}) });
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(200);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(40);
});
afterEach(() => {
  setPageHidden(false);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("浮かべた知らせを出しておく長さ", () => {
  it("渡した長さだけ出してから、消すように伝える", () => {
    const dismiss = vi.fn();
    render(<FloatNotice visibleMs={visibleMs} onDismiss={dismiss}>Copied.</FloatNotice>);

    waitFor(visibleMs - 1);
    expect(dismiss).not.toHaveBeenCalled();
    waitFor(1);
    expect(dismiss).toHaveBeenCalledTimes(1);
  });

  it("長さが null なら、自動では消さず、残り時間の帯も出さない", () => {
    const dismiss = vi.fn();
    const { container } = render(<FloatNotice visibleMs={null} onDismiss={dismiss}>Disconnected</FloatNotice>);

    waitFor(60 * 60 * 1_000);
    expect(dismiss).not.toHaveBeenCalled();
    expect(container.querySelector("[data-notice-countdown]")).toBeNull();
  });

  it("マウスを載せているあいだは消さず、離すと最初から数える", () => {
    const dismiss = vi.fn();
    const { container } = render(<FloatNotice visibleMs={visibleMs} onDismiss={dismiss}>Copied.</FloatNotice>);
    waitFor(visibleMs - 100);

    moveMouseTo(200, 420);
    waitFor(visibleMs * 4);
    expect(dismiss).not.toHaveBeenCalled();
    // 載せているあいだ、残り時間の帯も止まる。
    expect(container.querySelector("[data-notice-countdown]")).toHaveAttribute("data-notice-countdown", "paused");

    moveMouseTo(50, 420);
    waitFor(visibleMs - 1);
    expect(dismiss).not.toHaveBeenCalled();
    waitFor(1);
    expect(dismiss).toHaveBeenCalledTimes(1);
  });

  it("ページが裏に回っているあいだは消さず、戻ってきてから数え始める", () => {
    const dismiss = vi.fn();
    setPageHidden(true);
    render(<FloatNotice visibleMs={visibleMs} onDismiss={dismiss}>Copied.</FloatNotice>);
    waitFor(visibleMs * 4);
    expect(dismiss).not.toHaveBeenCalled();

    act(() => setPageHidden(false));
    waitFor(visibleMs);
    expect(dismiss).toHaveBeenCalledTimes(1);
  });

  it("中身が次の段へ替わると、消すまでの時間を最初から数える", () => {
    const dismiss = vi.fn();
    const { rerender } = render(<FloatNotice turn="first" visibleMs={visibleMs} onDismiss={dismiss}>First.</FloatNotice>);
    waitFor(visibleMs - 100);

    rerender(<FloatNotice turn="second" visibleMs={visibleMs} onDismiss={dismiss}>Second.</FloatNotice>);
    waitFor(visibleMs - 1);
    expect(dismiss).not.toHaveBeenCalled();
    waitFor(1);
    expect(dismiss).toHaveBeenCalledTimes(1);
  });

  it("終わる時刻の決まった知らせは、載せているあいだも残り時間が減り、過ぎてから離すとすぐ消える", () => {
    const dismiss = vi.fn();
    const { container } = render(<FloatNotice visibleMs={visibleMs} countsWhileHeld onDismiss={dismiss}>Closed pelican</FloatNotice>);
    moveMouseTo(200, 420);
    waitFor(visibleMs * 2);
    expect(dismiss).not.toHaveBeenCalled();
    expect(container.querySelector("[data-notice-countdown]")).toHaveAttribute("data-notice-countdown", "running");

    moveMouseTo(50, 420);
    waitFor(0);
    expect(dismiss).toHaveBeenCalledTimes(1);
  });
});

describe("浮かべた知らせを指で払う", () => {
  type Point = { x: number; y: number };
  const from: Point = { x: 200, y: 420 };
  // 指を動かす回数と、1回の間隔。払ったと数えられない、ゆっくりした動きにする。
  const moves = 10;
  const slowMoveMs = 100;

  function showNotice({ placement = "bottom", swipes = true, onDismiss = vi.fn(), onUndo = vi.fn() }: {
    placement?: FloatNoticePlacement; swipes?: boolean; onDismiss?: () => void; onUndo?: () => void;
  } = {}) {
    render(
      <SwipeAwayContext.Provider value={swipes}>
        <FloatNoticePlacementContext.Provider value={placement}>
          <FloatNotice marker={{ "data-tested-notice": "" }} visibleMs={null} onDismiss={onDismiss} actions={<FloatNoticeAction onClick={onUndo}>Undo</FloatNoticeAction>}>
            Closed pelican
          </FloatNotice>
        </FloatNoticePlacementContext.Provider>
      </SwipeAwayContext.Provider>,
    );
    return { notice: document.querySelector<HTMLElement>("[data-tested-notice]")!, onDismiss, onUndo };
  }

  function touchAt(target: Element, type: "touchStart" | "touchMove", { x, y }: Point) {
    return fireEvent[type](target, { touches: [{ clientX: x, clientY: y }] });
  }

  // dragBy は、指を知らせに置き、離さずに across・down だけ、ゆっくり動かす。
  function dragBy(target: Element, { across = 0, down = 0 }: { across?: number; down?: number }) {
    touchAt(target, "touchStart", from);
    for (let step = 1; step <= moves; step += 1) {
      waitFor(slowMoveMs);
      touchAt(target, "touchMove", { x: from.x + (across * step) / moves, y: from.y + (down * step) / moves });
    }
    // 止めてから離す指は、払う速さを持たない。
    waitFor(slowMoveMs);
  }

  // 離した知らせが動き終わるまでの、十分に長い時間。
  const settledMs = 2_000;

  it.each([
    ["左へ", "bottom", { across: -120 }],
    ["右へ", "bottom", { across: 120 }],
    ["下の知らせを下へ", "bottom", { down: 120 }],
    ["上の知らせを上へ", "top", { down: -120 }],
  ] as const)("%s払うと消える", (_, placement, drag) => {
    const { notice, onDismiss } = showNotice({ placement });
    dragBy(notice, drag);
    fireEvent.touchEnd(notice, { touches: [] });
    waitFor(settledMs);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["下の知らせを上へ", "bottom", { down: -120 }],
    ["上の知らせを下へ", "top", { down: 120 }],
    ["少しだけ横へ", "bottom", { across: 30 }],
  ] as const)("%s動かして離すと、消えずに元の位置へ戻る", (_, placement, drag) => {
    const { notice, onDismiss } = showNotice({ placement });
    dragBy(notice, drag);
    expect(notice.style.transform).not.toBe("");
    fireEvent.touchEnd(notice, { touches: [] });
    waitFor(settledMs);
    expect(notice.style.transform).toBe("");
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("動きを取り消された指では、遠くまで動かしていても消えない", () => {
    const { notice, onDismiss } = showNotice();
    dragBy(notice, { across: 120 });
    fireEvent.touchCancel(notice, { touches: [] });
    waitFor(settledMs);
    expect(notice.style.transform).toBe("");
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("消えていく途中でつかみ直すと、消えずに指に付いてくる", () => {
    const { notice, onDismiss } = showNotice();
    dragBy(notice, { across: 120 });
    fireEvent.touchEnd(notice, { touches: [] });
    waitFor(50);
    touchAt(notice, "touchStart", from);
    waitFor(settledMs);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("ボタンの上から払うと、離したときにそのボタンを押さない", () => {
    showNotice();
    const undo = screen.getByRole("button", { name: "Undo" });
    dragBy(undo, { across: 120 });
    // fireEvent は、preventDefault が呼ばれると false を返す。ブラウザはそのとき click を起こさない。
    expect(fireEvent.touchEnd(undo, { touches: [] })).toBe(false);
  });

  it("動かさずに離した指は、ボタンのタップのままにする", () => {
    const { onDismiss } = showNotice();
    const undo = screen.getByRole("button", { name: "Undo" });
    touchAt(undo, "touchStart", from);
    expect(fireEvent.touchEnd(undo, { touches: [] })).toBe(true);
    waitFor(settledMs);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("払えない画面では、指を動かしても付いてこない", () => {
    const { notice, onDismiss } = showNotice({ swipes: false });
    dragBy(notice, { across: 120 });
    expect(notice.style.transform).toBe("");
    fireEvent.touchEnd(notice, { touches: [] });
    waitFor(settledMs);
    expect(onDismiss).not.toHaveBeenCalled();
  });
});
