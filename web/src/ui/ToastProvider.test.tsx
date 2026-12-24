import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toastVisibleMs } from "./ExpiringToast";
import { ToastProvider } from "./ToastProvider";
import { useToast } from "./useToast";

function Trigger({ message, tone, toastKey }: { message: string; tone?: "success"; toastKey?: string }) {
  const showToast = useToast();
  return <button type="button" onClick={() => showToast(message, { ...(tone === undefined ? {} : { tone }), ...(toastKey === undefined ? {} : { key: toastKey }) })}>{message}</button>;
}

describe("ToastProvider", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("shows a notice in the live region and takes it away after it has been read", () => {
    render(<ToastProvider><Trigger message="Saved." /></ToastProvider>);
    act(() => screen.getByRole("button", { name: "Saved." }).click());
    expect(screen.getByRole("status")).toHaveTextContent("Saved.");

    act(() => { vi.advanceTimersByTime(toastVisibleMs); });
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  it("replaces the previous notice and gives the new one its full time", () => {
    render(<ToastProvider><Trigger message="First." /><Trigger message="Second." /></ToastProvider>);
    act(() => screen.getByRole("button", { name: "First." }).click());
    act(() => { vi.advanceTimersByTime(toastVisibleMs - 100); });
    act(() => screen.getByRole("button", { name: "Second." }).click());
    expect(screen.getByRole("status")).toHaveTextContent("Second.");
    expect(screen.getByRole("status")).not.toHaveTextContent("First.");

    act(() => { vi.advanceTimersByTime(toastVisibleMs - 100); });
    expect(screen.getByRole("status")).toHaveTextContent("Second.");
  });

  it("同じ key で出し直すと、出ている知らせの文を替え、消えるまでの時間を数え直す", () => {
    render(<ToastProvider><Trigger message="1 upload completed" toastKey="uploads" /><Trigger message="2 uploads completed" toastKey="uploads" /></ToastProvider>);
    act(() => screen.getByRole("button", { name: "1 upload completed" }).click());
    const shown = screen.getByRole("status").firstElementChild;
    act(() => { vi.advanceTimersByTime(toastVisibleMs - 100); });
    act(() => screen.getByRole("button", { name: "2 uploads completed" }).click());
    // 出し直さず、同じ知らせの文が替わる（出る動きをもう一度付けない）。
    expect(screen.getByRole("status").firstElementChild).toBe(shown);
    expect(screen.getByRole("status")).toHaveTextContent("2 uploads completed");

    act(() => { vi.advanceTimersByTime(toastVisibleMs - 100); });
    expect(screen.getByRole("status")).toHaveTextContent("2 uploads completed");
    act(() => { vi.advanceTimersByTime(100); });
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  it("消えるまでの残り時間の帯を出し、同じ key で出し直すと帯を最初から描き直す", () => {
    render(<ToastProvider><Trigger message="1 upload completed" toastKey="uploads" /><Trigger message="2 uploads completed" toastKey="uploads" /></ToastProvider>);
    act(() => screen.getByRole("button", { name: "1 upload completed" }).click());
    const countdown = screen.getByRole("status").querySelector("[data-notice-countdown]");
    expect(countdown).toHaveStyle({ animationDuration: `${toastVisibleMs}ms` });

    act(() => screen.getByRole("button", { name: "2 uploads completed" }).click());
    const recounted = screen.getByRole("status").querySelector("[data-notice-countdown]");
    expect(recounted).not.toBeNull();
    expect(recounted).not.toBe(countdown);
  });

  it("does nothing outside the provider, so a part can be drawn on its own", () => {
    render(<Trigger message="Alone." />);
    act(() => screen.getByRole("button", { name: "Alone." }).click());
    expect(screen.queryByRole("status")).toBeNull();
  });
});
