import { act, render, screen } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useNavigationSwipe } from "./useNavigationSwipe";

const panelWidth = 300;

function Harness({ initiallyOpen = false, onOpenChange }: { initiallyOpen?: boolean; onOpenChange: (open: boolean) => void }) {
  const [open, setOpen] = useState(initiallyOpen);
  const panelRef = useRef<HTMLElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  useNavigationSwipe({
    enabled: true,
    open,
    panelRef,
    backdropRef,
    onOpenChange: (next) => {
      setOpen(next);
      onOpenChange(next);
    },
  });
  return (
    <div>
      <nav ref={panelRef} aria-label="navigation" />
      <div ref={backdropRef} data-testid="backdrop" onClick={() => setOpen(false)} />
      <p>page</p>
      <div data-terminal-host="">terminal</div>
      <button type="button" data-owns-touch="">joystick</button>
      <p>selected text</p>
      <span>{open ? "open" : "closed"}</span>
    </div>
  );
}

// touch sends one touch event the way a browser does: touches lists the fingers still down, and the event's
// time is what the hook measures a flick with.
function touch(target: Element, type: "touchstart" | "touchmove" | "touchend", { x, y, at }: { x: number; y: number; at: number }) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "touches", { value: type === "touchend" ? [] : [{ clientX: x, clientY: y }] });
  Object.defineProperty(event, "timeStamp", { value: at });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

// swipe moves a finger from one point to another in steps, slowly enough not to count as a flick.
function swipe(target: Element, from: [number, number], to: [number, number]) {
  const steps = 10;
  touch(target, "touchstart", { x: from[0], y: from[1], at: 0 });
  for (let step = 1; step <= steps; step += 1) {
    const x = from[0] + ((to[0] - from[0]) * step) / steps;
    const y = from[1] + ((to[1] - from[1]) * step) / steps;
    touch(target, "touchmove", { x, y, at: step * 100 });
  }
  touch(target, "touchend", { x: to[0], y: to[1], at: steps * 100 + 10 });
}

function renderHarness(initiallyOpen = false) {
  const onOpenChange = vi.fn();
  render(<Harness initiallyOpen={initiallyOpen} onOpenChange={onOpenChange} />);
  const panel = screen.getByRole("navigation", { name: "navigation" });
  vi.spyOn(panel, "getBoundingClientRect").mockReturnValue({ width: panelWidth } as DOMRect);
  return { onOpenChange, panel };
}

// The spring that finishes a drag runs on animation frames; the tests move its time by hand.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["requestAnimationFrame", "cancelAnimationFrame", "performance"] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function finishSettling() {
  act(() => {
    vi.advanceTimersByTime(2000);
  });
}

function shownOffset(panel: HTMLElement): number {
  return Number(/translateX\((-?[\d.]+)px\)/.exec(panel.style.transform)?.[1]);
}

describe("useNavigationSwipe", () => {
  it("opens the navigation when a finger drags it out past a third of its width", () => {
    const { onOpenChange, panel } = renderHarness();

    swipe(screen.getByText("page"), [150, 400], [270, 410]);
    finishSettling();

    expect(onOpenChange).toHaveBeenCalledWith(true);
    expect(screen.getByText("open")).toBeInTheDocument();
    expect(panel.style.transform).toBe("");
  });

  it("lets the panel go back when the drag is short and slow", () => {
    const { onOpenChange } = renderHarness();

    swipe(screen.getByText("page"), [150, 400], [200, 400]);

    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByText("closed")).toBeInTheDocument();
  });

  it("follows the finger while it drags", () => {
    const { panel } = renderHarness();
    const page = screen.getByText("page");

    touch(page, "touchstart", { x: 100, y: 400, at: 0 });
    const moving = touch(page, "touchmove", { x: 220, y: 400, at: 100 });

    expect(panel.style.transform).toBe(`translateX(${120 - panelWidth}px)`);
    expect(moving.defaultPrevented).toBe(true);
  });

  it("darkens the backdrop as far as the panel is out, and hands it back with the panel", () => {
    renderHarness();
    const page = screen.getByText("page");
    const backdrop = screen.getByTestId("backdrop");

    touch(page, "touchstart", { x: 100, y: 400, at: 0 });
    touch(page, "touchmove", { x: 220, y: 400, at: 100 });
    expect(backdrop.style.opacity).toBe(String(1 + (120 - panelWidth) / panelWidth));

    touch(page, "touchend", { x: 220, y: 400, at: 110 });
    finishSettling();
    expect(backdrop.style.opacity).toBe("");
  });

  it("carries on at the speed the finger let go with, and can be caught on the way", () => {
    const { panel } = renderHarness();
    const page = screen.getByText("page");

    // A flick: 60px in 20ms, three times the speed that counts as one.
    touch(page, "touchstart", { x: 100, y: 400, at: 0 });
    touch(page, "touchmove", { x: 140, y: 400, at: 100 });
    touch(page, "touchmove", { x: 200, y: 400, at: 120 });
    touch(page, "touchend", { x: 200, y: 400, at: 125 });
    const released = 100 - panelWidth;
    act(() => {
      vi.advanceTimersByTime(48);
    });
    const onTheWay = shownOffset(panel);
    expect(onTheWay).toBeGreaterThan(released);
    expect(onTheWay).toBeLessThan(0);

    // A finger lands on the moving panel and takes it from where it is.
    touch(page, "touchstart", { x: 300, y: 400, at: 200 });
    touch(page, "touchmove", { x: 280, y: 400, at: 300 });
    expect(shownOffset(panel)).toBeCloseTo(onTheWay - 20, 0);
  });

  // 開いたことを伝えると画面全体を描き直すので、離した瞬間に伝えると、板がそこで止まってから跳ぶ。
  it("指を離した板が着くまで、開いたことを伝えない", () => {
    const { onOpenChange, panel } = renderHarness();

    swipe(screen.getByText("page"), [150, 400], [270, 400]);
    act(() => {
      vi.advanceTimersByTime(48);
    });
    expect(shownOffset(panel)).toBeGreaterThan(120 - panelWidth);
    expect(onOpenChange).not.toHaveBeenCalled();

    finishSettling();
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(true);
    expect(panel.style.transform).toBe("");
  });

  it("着く前に触れると、その指が押すより先に、開いたことを伝える", () => {
    const { onOpenChange, panel } = renderHarness();

    swipe(screen.getByText("page"), [150, 400], [270, 400]);
    touch(panel, "touchstart", { x: 40, y: 200, at: 1100 });
    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(true);

    touch(panel, "touchend", { x: 40, y: 200, at: 1150 });
    finishSettling();
    expect(onOpenChange).toHaveBeenCalledOnce();
    expect(panel.style.transform).toBe("");
  });

  it("動きを減らす設定で、開いたあと後ろの地を押して閉じた板は、また閉じた所から指に付いてくる", () => {
    document.documentElement.dataset.motion = "reduce";
    try {
      const { panel } = renderHarness();
      const page = screen.getByText("page");
      swipe(page, [100, 400], [300, 400]);
      act(() => screen.getByTestId("backdrop").click());
      expect(screen.getByText("closed")).toBeInTheDocument();
      touch(page, "touchstart", { x: 100, y: 400, at: 5000 });
      touch(page, "touchmove", { x: 150, y: 400, at: 5100 });
      expect(shownOffset(panel)).toBe(50 - panelWidth);
    } finally {
      delete document.documentElement.dataset.motion;
    }
  });

  it("leaves a scroll up or down to the page", () => {
    const { onOpenChange, panel } = renderHarness();

    swipe(screen.getByText("page"), [150, 600], [190, 200]);

    expect(onOpenChange).not.toHaveBeenCalled();
    expect(panel.style.transform).toBe("");
  });

  it("opens the navigation with a sideways swipe over the terminal, which scrolls only up and down", () => {
    const { onOpenChange } = renderHarness();

    swipe(screen.getByText("terminal"), [100, 400], [300, 400]);
    finishSettling();

    expect(onOpenChange).toHaveBeenCalledWith(true);
  });

  it("leaves a sideways drag on a part that reads the finger itself (the key bar's joystick) to that part", () => {
    const { onOpenChange, panel } = renderHarness();

    swipe(screen.getByText("joystick"), [100, 600], [300, 600]);

    expect(onOpenChange).not.toHaveBeenCalled();
    expect(panel.style.transform).toBe("");
  });

  it("leaves a finger that pressed long before moving to the text it selects", () => {
    const { onOpenChange, panel } = renderHarness();
    const terminal = screen.getByText("terminal");

    touch(terminal, "touchstart", { x: 100, y: 400, at: 0 });
    touch(terminal, "touchmove", { x: 102, y: 400, at: 450 });
    touch(terminal, "touchmove", { x: 200, y: 400, at: 500 });
    touch(terminal, "touchmove", { x: 300, y: 400, at: 600 });
    touch(terminal, "touchend", { x: 300, y: 400, at: 610 });

    expect(onOpenChange).not.toHaveBeenCalled();
    expect(panel.style.transform).toBe("");
  });

  it("leaves a swipe that starts on selected text to the selection", () => {
    const { onOpenChange } = renderHarness();
    const selected = screen.getByText("selected text");
    window.getSelection()?.selectAllChildren(selected);
    try {
      swipe(selected, [100, 400], [300, 400]);
    } finally {
      window.getSelection()?.removeAllRanges();
    }

    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("hands the panel back to the stylesheet when the finger left it where it settles", () => {
    const { onOpenChange, panel } = renderHarness();
    const page = screen.getByText("page");

    // Dragged all the way out: nothing is left to animate, so no transition would end.
    swipe(page, [10, 400], [10 + panelWidth + 40, 400]);
    finishSettling();

    expect(onOpenChange).toHaveBeenCalledWith(true);
    expect(panel.style.transform).toBe("");
    expect(panel.dataset.navigationDragging).toBeUndefined();
  });

  it("does not let a second finger leave the panel half out", () => {
    const { onOpenChange, panel } = renderHarness();
    const page = screen.getByText("page");

    touch(page, "touchstart", { x: 100, y: 400, at: 0 });
    touch(page, "touchmove", { x: 200, y: 400, at: 100 });
    touch(page, "touchstart", { x: 150, y: 500, at: 150 });
    touch(page, "touchmove", { x: 260, y: 400, at: 200 });
    touch(page, "touchend", { x: 260, y: 400, at: 260 });
    finishSettling();

    expect(onOpenChange).toHaveBeenCalledWith(true);
    expect(panel.style.transform).toBe("");
  });

  // ブラウザはタッチの続きを、指を置いた要素へ送る。遅いスマホが開いた画面を描いている途中で、その要素がページから
  // 外れたあとも送り続け、そのイベントは document まで上がってこない。
  it("finishes a swipe whose element under the finger left the page on the way", () => {
    const { onOpenChange, panel } = renderHarness();
    const underFinger = document.createElement("p");
    document.body.append(underFinger);

    touch(underFinger, "touchstart", { x: 150, y: 400, at: 0 });
    touch(underFinger, "touchmove", { x: 170, y: 400, at: 100 });
    underFinger.remove();
    for (const [x, at] of [[220, 200], [270, 300]] as const) touch(underFinger, "touchmove", { x, y: 400, at });
    touch(underFinger, "touchend", { x: 270, y: 400, at: 310 });
    finishSettling();

    expect(onOpenChange).toHaveBeenCalledWith(true);
    expect(panel.style.transform).toBe("");
  });

  it("closes the open navigation with a swipe to the left", () => {
    const { onOpenChange } = renderHarness(true);

    swipe(screen.getByText("page"), [280, 400], [100, 400]);
    finishSettling();

    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(screen.getByText("closed")).toBeInTheDocument();
  });
});
