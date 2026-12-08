import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import { TerminalOfflinePill } from "./TerminalOfflinePill";
import { offlineCoverFor } from "./offlineCover";
import type { StreamLink } from "./streamLink";
import type { SessionRecovery } from "./useSessionRecovery";

const connected: TerminalSession = {
  id: "a", kind: "ssh", alias: "pelican", workspaceId: "default", title: "pelican", startedAt: "2026-08-14T09:00:00Z", state: "connected", problem: "",
};
const live: StreamLink = { phase: "live" };

// スクリーンリーダーが live 領域から読む文。aria-hidden の中は読まれない。
function spokenText(node: Node): string {
  if (node instanceof Element && node.getAttribute("aria-hidden") === "true") return "";
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
  return [...node.childNodes].map(spokenText).join("");
}

type Shown = { session?: TerminalSession; link?: StreamLink; restored?: boolean; recovery?: SessionRecovery; onLinkNow?: () => void; onLinkStop?: () => void };

function Pill({ session = connected, link = live, restored = false, recovery, onLinkNow = () => undefined, onLinkStop = () => undefined }: Shown) {
  return (
    <TerminalOfflinePill
      state={{ cover: offlineCoverFor(session, link), restored }}
      session={session}
      placement="bottom"
      recovery={recovery}
      onLinkNow={onLinkNow}
      onLinkStop={onLinkStop}
    />
  );
}

afterEach(() => {
  vi.useRealTimers();
});

describe("切れているターミナルの知らせ", () => {
  it("つながっているあいだは何も出さない", () => {
    render(<Pill />);

    expect(screen.queryByRole("status")).toBeNull();
  });

  it("切れたリンクは、秒読みを毎秒読み上げず、回数が変わったときだけ読み上げる", () => {
    const { rerender } = render(<Pill link={{ phase: "waiting", attempt: 2, seconds: 4 }} />);
    const status = screen.getByRole("status");
    const firstSecond = spokenText(status);

    rerender(<Pill link={{ phase: "waiting", attempt: 2, seconds: 3 }} />);

    expect(status).toHaveTextContent("Connection dropped");
    expect(status).toHaveTextContent("attempt 2 in 3s");
    expect(firstSecond).toContain("Waiting to make attempt 2");
    expect(spokenText(status)).toBe(firstSecond);

    rerender(<Pill link={{ phase: "waiting", attempt: 3, seconds: 2 }} />);

    expect(spokenText(status)).toContain("Waiting to make attempt 3");
  });

  it("待っているあいだは、今すぐつなぐことも、再試行を止めることもできる", async () => {
    const onLinkNow = vi.fn();
    const onLinkStop = vi.fn();
    render(<Pill link={{ phase: "waiting", attempt: 2, seconds: 4 }} onLinkNow={onLinkNow} onLinkStop={onLinkStop} />);

    await userEvent.click(screen.getByRole("button", { name: "Now" }));
    await userEvent.click(screen.getByRole("button", { name: "Stop" }));

    expect(onLinkNow).toHaveBeenCalledOnce();
    expect(onLinkStop).toHaveBeenCalledOnce();
  });

  it("再試行を止めたあとは、つなぎ直すボタンだけを出す", async () => {
    const onLinkNow = vi.fn();
    render(<Pill link={{ phase: "stopped", gone: false }} onLinkNow={onLinkNow} />);

    expect(screen.getByRole("status")).toHaveTextContent("Retrying stopped");
    await userEvent.click(screen.getByRole("button", { name: "Connect" }));

    expect(onLinkNow).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
  });

  it("SSHの再接続は、次に試すまでを秒読みし、試しているあいだはそう言う", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-27T05:00:00Z"));
    const reconnecting: TerminalSession = {
      ...connected, state: "reconnecting",
      reconnect: { attempt: 2, limit: 5, retryAt: "2026-10-27T05:00:03Z", problem: "reconnect_failed" },
    };
    render(<Pill session={reconnecting} />);

    expect(screen.getByRole("status")).toHaveTextContent("Reconnecting");
    expect(screen.getByRole("status")).toHaveTextContent("2/5 in 3s");

    act(() => { vi.advanceTimersByTime(3_000); });

    expect(screen.getByRole("status")).toHaveTextContent("2/5, connecting…");
  });

  it("SSHの再接続を止められる", async () => {
    const stopReconnecting = vi.fn();
    const reconnecting: TerminalSession = {
      ...connected, state: "reconnecting",
      reconnect: { attempt: 1, limit: 5, retryAt: "2026-10-27T05:00:03Z", problem: "reconnect_failed" },
    };
    render(<Pill session={reconnecting} recovery={{ reconnect: () => undefined, reconnectBusy: false, reconnectFailed: false, stopReconnecting, stopBusy: false }} />);

    await userEvent.click(screen.getByRole("button", { name: "Stop" }));

    expect(stopReconnecting).toHaveBeenCalledOnce();
  });

  it("ネットワークを待っているあいだは、回数を数えない", () => {
    const waiting: TerminalSession = {
      ...connected, state: "reconnecting",
      reconnect: { attempt: 2, limit: 5, retryAt: "2026-10-27T05:00:03Z", problem: "connect_no_network", waitingForNetwork: true },
    };
    render(<Pill session={waiting} />);

    expect(screen.getByRole("status")).toHaveTextContent("Waiting for the network");
    expect(screen.getByRole("status")).not.toHaveTextContent("2/5");
  });

  it("つながり直した直後は、つながったと言い、ボタンを出さない", () => {
    render(<Pill restored />);

    expect(screen.getByRole("status")).toHaveTextContent("Connected");
    expect(screen.queryByRole("button")).toBeNull();
  });
});
