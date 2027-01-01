import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { KeyBar } from "./KeyBar";
import { defaultKeyBarLayout, type KeyBarLayout } from "../keybar/keyBarLayout";
import { mobileViewportQuery } from "../ui/useMediaQuery";
import { modifierDoubleTapMilliseconds, releasedModifiers, type Modifiers } from "./modifierLatch";
import { fakeAndroidBridge } from "../android/fakeAndroidBridge";
import { fakeSettingsServer } from "../testing/settingsServer";

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); delete document.documentElement.dataset.keyboardOpen; });

// stubPhoneScreen は、キーバーを出すスマホの画面の幅にする。
function stubPhoneScreen() {
  vi.stubGlobal("matchMedia", vi.fn((query: string) => ({
    matches: query === mobileViewportQuery,
    media: query,
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
    addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(), onchange: null,
  })));
}

function showMobileKeyBar(modifiers: Modifiers = releasedModifiers, layout: KeyBarLayout = defaultKeyBarLayout, directInput = false) {
  stubPhoneScreen();
  const onKey = vi.fn();
  const onTap = vi.fn();
  const onDirectInput = vi.fn();
  render(<KeyBar layout={layout} modifiers={modifiers} directInput={directInput} onKey={onKey} onTap={onTap} onDirectInput={onDirectInput} />);
  return { onKey, onTap, onDirectInput };
}

describe("mobile key bar", () => {
  it("has no keyboard button unless the terminal opens the keyboard only from it", () => {
    showMobileKeyBar();
    expect(screen.queryByRole("button", { name: "Show keyboard" })).not.toBeInTheDocument();
  });

  it("opens the keyboard from its keyboard button, and closes it from there once it is up", async () => {
    stubPhoneScreen();
    const field = document.createElement("textarea");
    document.body.appendChild(field);
    const onShowKeyboard = vi.fn(() => field.focus());
    render(<KeyBar layout={defaultKeyBarLayout} modifiers={releasedModifiers} directInput={false} onKey={vi.fn()} onTap={vi.fn()}
      onDirectInput={vi.fn()} onShowKeyboard={onShowKeyboard} />);

    const show = screen.getByRole("button", { name: "Show keyboard" });
    expect(fireEvent.pointerDown(show, { cancelable: true })).toBe(false);
    fireEvent.click(show);
    expect(onShowKeyboard).toHaveBeenCalledOnce();
    expect(field).toHaveFocus();

    // useAppViewport が、キーボードが上がったことを印にする。
    await act(async () => { document.documentElement.dataset.keyboardOpen = "true"; });
    const hide = screen.getByRole("button", { name: "Hide keyboard" });
    fireEvent.pointerDown(hide, { cancelable: true });
    fireEvent.click(hide);
    expect(field).not.toHaveFocus();
    expect(onShowKeyboard).toHaveBeenCalledOnce();
    field.remove();
  });

  it("is felt in the Android app as each key goes down, as the phone's keyboard is", () => {
    const bridge = fakeAndroidBridge();
    vi.stubGlobal("sshcAndroid", bridge);
    showMobileKeyBar();
    for (const name of ["Esc", "Ctrl", "Up arrow", "Extra keys"]) {
      fireEvent.pointerDown(screen.getByRole("button", { name }), { cancelable: true });
    }
    expect(bridge.performHapticFeedback).toHaveBeenCalledTimes(4);
    expect(bridge.performHapticFeedback).toHaveBeenCalledWith("keyPress");
  });

  it("shows common keys in the phone landscape layout and tucks symbols behind extra keys", () => {
    showMobileKeyBar();
    expect(window.matchMedia).toHaveBeenCalledWith(mobileViewportQuery);
    for (const label of ["Ctrl", "Ctrl+C", "Esc", "Tab", "Left arrow", "Up arrow", "Down arrow", "Right arrow"]) {
      expect(screen.getByRole("button", { name: label })).toBeVisible();
    }
    expect(screen.queryByRole("button", { name: "|" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Extra keys" })).toHaveAttribute("aria-expanded", "false");
  });

  it("名前が1列に収まらないキーには2列を渡し、行の幅をキーの数ではなく列の数で分ける", () => {
    // 幅 360px のスマホの行。1列のキーが8個と、8文字の名前のキーで、10列になる。
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(340);
    showMobileKeyBar(releasedModifiers, {
      keys: [
        { key: "Escape" }, { key: "Tab" }, { key: "Enter" }, { key: "Home" },
        { key: "ArrowLeft" }, { key: "ArrowUp" }, { key: "ArrowDown" }, { key: "ArrowRight" },
        { label: "git pull", text: "git pull" },
      ],
      moreKeys: [],
    });

    expect(screen.getByRole("button", { name: "git pull" }).style.getPropertyValue("--key-columns")).toBe("2");
    const row = document.querySelector("[data-key-bar-keys]")!.parentElement!;
    expect(row.style.getPropertyValue("--key-bar-key-width")).toBe("34px");
  });

  it("sends an extra key and returns to the compact bar, leaving an open keyboard open", () => {
    const { onKey } = showMobileKeyBar();
    const input = document.createElement("textarea");
    document.body.appendChild(input);
    input.focus();
    document.documentElement.dataset.keyboardOpen = "true";
    const more = screen.getByRole("button", { name: "Extra keys" });
    expect(fireEvent.pointerDown(more, { cancelable: true })).toBe(false);
    fireEvent.click(more);
    const symbol = screen.getByRole("button", { name: "|" });
    expect(fireEvent.pointerDown(symbol, { cancelable: true })).toBe(false);
    fireEvent.click(symbol);
    expect(onKey).toHaveBeenCalledWith({ label: "|", text: "|" });
    expect(input).toHaveFocus();
    expect(more).toHaveAttribute("aria-expanded", "false");
    input.remove();
  });

  it("does not bring a closed keyboard up when Ctrl or an arrow is tapped", () => {
    const { onKey, onTap } = showMobileKeyBar();
    const input = document.createElement("textarea");
    document.body.appendChild(input);
    input.focus();
    document.documentElement.dataset.keyboardOpen = "false";
    // Android shows the keyboard on a tap while a text field has the focus, so the field lets go of it.
    const ctrl = screen.getByRole("button", { name: "Ctrl" });
    expect(fireEvent.pointerDown(ctrl, { cancelable: true })).toBe(false);
    fireEvent.click(ctrl);
    expect(onTap).toHaveBeenCalledWith("ctrl");
    expect(input).not.toHaveFocus();
    input.focus();
    const up = screen.getByRole("button", { name: "Up arrow" });
    fireEvent.pointerDown(up, { cancelable: true });
    fireEvent.click(up);
    expect(onKey).toHaveBeenCalledWith({ key: "ArrowUp" });
    expect(input).not.toHaveFocus();
    expect(up).not.toHaveFocus();
    input.remove();
  });

  it("sends Ctrl+C in one tap, without Ctrl and without bringing a closed keyboard up", () => {
    const { onKey, onTap } = showMobileKeyBar();
    const input = document.createElement("textarea");
    document.body.appendChild(input);
    input.focus();
    document.documentElement.dataset.keyboardOpen = "false";
    const interrupt = screen.getByRole("button", { name: "Ctrl+C" });
    expect(interrupt).toHaveTextContent("^C");
    expect(fireEvent.pointerDown(interrupt, { cancelable: true })).toBe(false);
    fireEvent.click(interrupt);
    expect(onKey).toHaveBeenCalledWith({ key: "Ctrl+C" });
    expect(onTap).not.toHaveBeenCalled();
    expect(input).not.toHaveFocus();
    input.remove();
  });

  it("keeps the popup open for a second tap on Alt, then dismisses it", () => {
    vi.useFakeTimers();
    try {
      const { onTap } = showMobileKeyBar();
      fireEvent.click(screen.getByRole("button", { name: "Extra keys" }));
      fireEvent.click(screen.getByRole("button", { name: "Alt" }));
      fireEvent.click(screen.getByRole("button", { name: "Alt" }));
      expect(onTap).toHaveBeenCalledTimes(2);
      expect(onTap).toHaveBeenCalledWith("alt");
      act(() => { vi.advanceTimersByTime(modifierDoubleTapMilliseconds); });
      expect(screen.getByRole("button", { name: "Extra keys" })).toHaveAttribute("aria-expanded", "false");
    } finally {
      vi.useRealTimers();
    }
  });

  it("underlines a locked modifier, and not one held for the next key only", () => {
    showMobileKeyBar({ ctrl: "locked", alt: "once", shift: "off" });
    const locked = screen.getByRole("button", { name: "Ctrl (locked)" });
    expect(locked).toHaveAttribute("aria-pressed", "true");
    expect(locked.querySelector("[data-locked]")).not.toBeNull();
    const more = screen.getByRole("button", { name: "Extra keys" });
    expect(more).toHaveTextContent("Alt");
    expect(more.querySelector("[data-locked]")).toBeNull();
  });

  it("underlines 「…」 while the modifier locked behind it is out of sight", () => {
    showMobileKeyBar({ ctrl: "off", alt: "locked", shift: "off" });
    expect(screen.getByRole("button", { name: "Extra keys" }).querySelector("[data-locked]")).not.toBeNull();
  });

  it("holds Shift for the next key like Ctrl and Alt", () => {
    const { onTap } = showMobileKeyBar(releasedModifiers, { keys: [{ key: "Shift" }, { key: "Tab" }], moreKeys: [] });
    fireEvent.click(screen.getByRole("button", { name: "Shift" }));
    expect(onTap).toHaveBeenCalledWith("shift");
  });

  it("lays the keys out as the key bar preset says, with Ctrl and Alt anywhere", () => {
    const { onKey, onTap } = showMobileKeyBar(releasedModifiers, {
      keys: [{ key: "Alt" }, { key: "F5" }, { label: "git st", text: "git status", enter: true }],
      moreKeys: [{ key: "Control" }],
    });
    fireEvent.click(screen.getByRole("button", { name: "Alt" }));
    expect(onTap).toHaveBeenCalledWith("alt");
    fireEvent.click(screen.getByRole("button", { name: "F5" }));
    expect(onKey).toHaveBeenCalledWith({ key: "F5" });
    fireEvent.click(screen.getByRole("button", { name: "git st" }));
    expect(onKey).toHaveBeenCalledWith({ label: "git st", text: "git status", enter: true });
    expect(screen.queryByRole("button", { name: "Esc" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Extra keys" }));
    fireEvent.click(screen.getByRole("button", { name: "Ctrl" }));
    expect(onTap).toHaveBeenCalledWith("ctrl");
  });

  it("leaves out 「…」 when no key sits behind it", () => {
    showMobileKeyBar(releasedModifiers, { keys: [{ key: "Escape" }], moreKeys: [] });
    expect(screen.getByRole("button", { name: "Esc" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Extra keys" })).not.toBeInTheDocument();
  });

  it("switches where typing goes with the direct input key, which reads as pressed while typing goes to the terminal", () => {
    const { onDirectInput, onKey } = showMobileKeyBar(releasedModifiers, defaultKeyBarLayout, true);
    const toggle = screen.getByRole("button", { name: "Type into the terminal" });
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(fireEvent.pointerDown(toggle, { cancelable: true })).toBe(false);
    fireEvent.click(toggle);
    expect(onDirectInput).toHaveBeenCalledOnce();
    expect(onKey).not.toHaveBeenCalled();
  });
});

describe("the key bar's arrow joystick", () => {
  const joystickLayout: KeyBarLayout = { keys: [{ key: "Escape" }, { key: "ArrowJoystick" }], moreKeys: [] };

  // pushJoystick は、ジョイスティックを押し、そこから dx・dy だけ指を動かす。
  function pushJoystick(dx: number, dy: number) {
    const joystick = screen.getByRole("button", { name: "Arrow joystick" });
    fireEvent.pointerDown(joystick, { pointerId: 1, clientX: 100, clientY: 600, cancelable: true });
    fireEvent.pointerMove(joystick, { pointerId: 1, clientX: 100 + dx, clientY: 600 + dy });
    return {
      joystick,
      letGo: () => fireEvent.pointerUp(joystick, { pointerId: 1, clientX: 100 + dx, clientY: 600 + dy }),
    };
  }

  function sentArrows(onKey: ReturnType<typeof vi.fn>) {
    return onKey.mock.calls.map(([key]) => (key as { key: string }).key);
  }

  it("sends the arrow it is held toward, repeats it while held, and stops when let go", () => {
    vi.useFakeTimers();
    try {
      const { onKey } = showMobileKeyBar(releasedModifiers, joystickLayout);
      const { letGo } = pushJoystick(2, -30);
      expect(sentArrows(onKey)).toEqual(["ArrowUp"]);
      act(() => { vi.advanceTimersByTime(1_000); });
      const whileHeld = onKey.mock.calls.length;
      expect(whileHeld).toBeGreaterThan(2);
      letGo();
      act(() => { vi.advanceTimersByTime(1_000); });
      expect(onKey).toHaveBeenCalledTimes(whileHeld);
      expect(new Set(sentArrows(onKey))).toEqual(new Set(["ArrowUp"]));
    } finally {
      vi.useRealTimers();
    }
  });

  it("sends one arrow for a quick flick and nothing for a plain tap", () => {
    const { onKey } = showMobileKeyBar(releasedModifiers, joystickLayout);
    const joystick = screen.getByRole("button", { name: "Arrow joystick" });
    fireEvent.pointerDown(joystick, { pointerId: 1, clientX: 100, clientY: 600 });
    fireEvent.pointerUp(joystick, { pointerId: 1, clientX: 100, clientY: 640 });
    expect(sentArrows(onKey)).toEqual(["ArrowDown"]);

    fireEvent.pointerDown(joystick, { pointerId: 2, clientX: 100, clientY: 600 });
    fireEvent.pointerUp(joystick, { pointerId: 2, clientX: 102, clientY: 601 });
    expect(onKey).toHaveBeenCalledOnce();
  });

  it("shows a dial while held, whose knob follows the finger and goes back to the middle when let go", () => {
    showMobileKeyBar(releasedModifiers, joystickLayout);
    const { letGo } = pushJoystick(-18, 4);
    const dial = document.querySelector("[data-joystick-dial]");
    expect(dial).not.toBeNull();
    const knob = dial!.querySelector<HTMLElement>(".sshc-joystick-knob")!;
    expect(knob.style.translate).toBe("-18px 4px");
    expect(knob).toHaveAttribute("data-active");
    // いちばん倒すと外周の矢印に重なるので、送っている向きはつまみの中にも出す。
    expect(knob.querySelector("svg")).not.toBeNull();
    letGo();
    expect(knob.style.translate).toBe("0px 0px");
    expect(knob).not.toHaveAttribute("data-dragging");
  });

  it("repeats after the delay and at the speed the preset in use saved", () => {
    fakeSettingsServer({ presets: [{ id: "default", interface: { joystickRepeatDelayMilliseconds: 150, joystickVerticalRepeatsPerSecond: 30 } }] });
    vi.useFakeTimers();
    try {
      const { onKey } = showMobileKeyBar(releasedModifiers, joystickLayout);
      pushJoystick(0, 30);
      act(() => { vi.advanceTimersByTime(150 + 1_000); });
      // 押した1回、待ちのあとの1回、そのあと1秒に30回。
      expect(onKey).toHaveBeenCalledTimes(1 + 1 + 30);
    } finally {
      vi.useRealTimers();
    }
  });

  it("is felt as an arrow starts and as it turns, not on every repeat", () => {
    vi.useFakeTimers();
    try {
      const bridge = fakeAndroidBridge();
      vi.stubGlobal("sshcAndroid", bridge);
      showMobileKeyBar(releasedModifiers, joystickLayout);
      const { joystick } = pushJoystick(0, -30);
      act(() => { vi.advanceTimersByTime(1_000); });
      expect(bridge.performHapticFeedback).toHaveBeenCalledTimes(1);
      fireEvent.pointerMove(joystick, { pointerId: 1, clientX: 140, clientY: 596 });
      expect(bridge.performHapticFeedback).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps 「…」 open while the joystick behind it is held, and closes it once let go", () => {
    vi.useFakeTimers();
    try {
      const { onKey } = showMobileKeyBar(releasedModifiers, { keys: [{ key: "Escape" }], moreKeys: [{ key: "ArrowJoystick" }] });
      fireEvent.click(screen.getByRole("button", { name: "Extra keys" }));
      const { letGo } = pushJoystick(30, 0);
      act(() => { vi.advanceTimersByTime(1_000); });
      expect(onKey.mock.calls.length).toBeGreaterThan(2);
      expect(screen.getByRole("button", { name: "Extra keys" })).toHaveAttribute("aria-expanded", "true");
      letGo();
      expect(screen.getByRole("button", { name: "Extra keys" })).toHaveAttribute("aria-expanded", "false");
    } finally {
      vi.useRealTimers();
    }
  });
});
