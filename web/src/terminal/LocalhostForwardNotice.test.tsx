import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageProvider } from "../i18n/context";
import { LocalhostForwardNotice, localhostForwardNoticeMs } from "./LocalhostForwardNotice";
import type { LocalhostForwardNotice as Notice } from "./useLocalhostLinkForwarding";

const about = { id: 1, machine: "mirage", destination: "localhost:5173" };
const opened: Notice = { ...about, phase: "opened", url: "http://localhost:41234/", listen: "127.0.0.1:41234", forwardId: "pf-1", reused: false, stopping: false };

function showNotice(notice: Notice, handlers: { onStop?: () => void; onDismiss?: () => void } = {}) {
  return render(
    <LanguageProvider>
      <LocalhostForwardNotice notice={notice} onStop={handlers.onStop ?? vi.fn()} onDismiss={handlers.onDismiss ?? vi.fn()} />
    </LanguageProvider>,
  );
}

function setPageHidden(hidden: boolean) {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (hidden ? "hidden" : "visible") });
  document.dispatchEvent(new Event("visibilitychange"));
}

afterEach(() => {
  vi.useRealTimers();
  setPageHidden(false);
});

describe("localhost のリンクを転送して開いた知らせ", () => {
  it("どこを転送したかと開いたアドレスを出し、［転送を止める］で止める", () => {
    const onStop = vi.fn();
    showNotice(opened, { onStop });
    expect(screen.getByText("Opened localhost:5173 on mirage through a forward")).toBeVisible();
    expect(screen.getByRole("link", { name: "http://localhost:41234/" })).toHaveAttribute("href", "http://localhost:41234/");
    expect(screen.getByRole("button", { name: "Copy link" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Stop forwarding" }));
    expect(onStop).toHaveBeenCalledOnce();
  });

  it.each(["Copy link", "Stop forwarding", "Dismiss"])("［%s］をマウスで押しても、ターミナルからフォーカスを取らない", async (name) => {
    const terminal = document.createElement("textarea");
    document.body.append(terminal);
    terminal.focus();
    showNotice(opened);

    await userEvent.click(screen.getByRole("button", { name }));

    expect(terminal).toHaveFocus();
    terminal.remove();
  });

  it("転送を待つあいだは消えず、開いたあとはしばらくして消える", () => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();
    const { rerender } = showNotice({ ...about, phase: "forwarding" }, { onDismiss });
    expect(screen.getByText("Forwarding localhost:5173 on mirage…")).toBeVisible();
    act(() => { vi.advanceTimersByTime(localhostForwardNoticeMs * 2); });
    expect(onDismiss).not.toHaveBeenCalled();

    rerender(<LanguageProvider><LocalhostForwardNotice notice={opened} onStop={vi.fn()} onDismiss={onDismiss} /></LanguageProvider>);
    act(() => { vi.advanceTimersByTime(localhostForwardNoticeMs); });
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it("開いたタブの裏に回っているあいだは消さず、戻ってきてから数え始める", () => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();
    setPageHidden(true);
    showNotice(opened, { onDismiss });
    act(() => { vi.advanceTimersByTime(localhostForwardNoticeMs * 2); });
    expect(onDismiss).not.toHaveBeenCalled();

    act(() => setPageHidden(false));
    act(() => { vi.advanceTimersByTime(localhostForwardNoticeMs); });
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it("転送できなかったときは、理由を出す", () => {
    showNotice({ ...about, phase: "failed", reason: "The local port is already in use." });
    expect(screen.getByText("Could not forward localhost:5173 on mirage")).toBeVisible();
    expect(screen.getByText("The local port is already in use.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Stop forwarding" })).toBeNull();
  });
});
