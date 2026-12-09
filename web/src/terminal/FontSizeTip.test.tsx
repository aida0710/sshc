import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../i18n/context";
import { FontSizeTip } from "./FontSizeTip";
import { fontSizeTipVisibleMs, useFontSizeTip, type FontSizeTip as FontSizeTipState } from "./useFontSizeTip";

let tip: FontSizeTipState;

type TipActions = { onReset?: () => void; onMakeDefault?: () => void };

function Tip({ size, onReset = () => {}, onMakeDefault = () => {} }: { size: number } & TipActions) {
  tip = useFontSizeTip();
  return <FontSizeTip tip={tip} size={size} settingsSize={13} onReset={onReset} onMakeDefault={onMakeDefault} />;
}

function renderTip(size: number, actions: TipActions = {}) {
  return render(<LanguageProvider initial="en"><Tip size={size} {...actions} /></LanguageProvider>);
}

describe("FontSizeTip", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("shows nothing until the size is changed, then the size and a reset to the size in Settings", () => {
    const reset = vi.fn();
    renderTip(16, { onReset: reset });
    expect(screen.queryByRole("status")).toBeNull();

    act(() => tip.show());
    expect(screen.getByRole("status")).toHaveTextContent("16px");
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(reset).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Reset" })).toHaveAttribute("title", "Back to the size in Settings (13px)");
  });

  it("offers to make a size other than the one in Settings the default, next to the reset", () => {
    const makeDefault = vi.fn();
    renderTip(16, { onMakeDefault: makeDefault });
    act(() => tip.show());
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Reset", "Make default"]);
    fireEvent.click(screen.getByRole("button", { name: "Make default" }));
    expect(makeDefault).toHaveBeenCalledOnce();
  });

  it("offers no reset and nothing to make the default at the size in Settings", () => {
    renderTip(13);
    act(() => tip.show());
    expect(screen.getByRole("status")).toHaveTextContent("13px");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("goes away a while after the last change, but not while the pointer is on it", () => {
    renderTip(16);
    act(() => tip.show());
    act(() => { vi.advanceTimersByTime(fontSizeTipVisibleMs - 1); });
    act(() => tip.show());
    act(() => { vi.advanceTimersByTime(fontSizeTipVisibleMs - 1); });
    expect(screen.getByRole("status")).toBeInTheDocument();

    fireEvent.pointerEnter(screen.getByRole("status"));
    act(() => tip.show());
    act(() => { vi.advanceTimersByTime(fontSizeTipVisibleMs * 2); });
    expect(screen.getByRole("status")).toBeInTheDocument();

    fireEvent.pointerLeave(screen.getByRole("status"));
    act(() => { vi.advanceTimersByTime(fontSizeTipVisibleMs); });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("goes away a while after its size is back at the one in Settings, though the pointer never left it", () => {
    // ボタンが消えてティップが縮むと、ポインタはティップの外に残っても pointerleave を受け取らない。
    const { rerender } = renderTip(16);
    act(() => tip.show());
    fireEvent.pointerEnter(screen.getByRole("status"));
    rerender(<LanguageProvider initial="en"><Tip size={13} /></LanguageProvider>);
    act(() => tip.show());
    act(() => { vi.advanceTimersByTime(fontSizeTipVisibleMs); });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("keeps the focus where it was when either button is pressed", () => {
    renderTip(16);
    act(() => tip.show());
    for (const name of ["Reset", "Make default"]) {
      const button = screen.getByRole("button", { name });
      expect(fireEvent.pointerDown(button)).toBe(false);
      expect(fireEvent.mouseDown(button)).toBe(false);
    }
  });
});
