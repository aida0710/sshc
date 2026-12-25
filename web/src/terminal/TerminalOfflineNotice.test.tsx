import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import { TerminalOfflineNotice } from "./TerminalOfflineNotice";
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

type ShownProps = {
  session?: TerminalSession;
  link?: StreamLink;
  restored?: boolean;
  recovery?: SessionRecovery;
  onReviewHostKey?: () => void;
  onLinkNow?: () => void;
  onLinkStop?: () => void;
  onCloseSession?: () => void;
  inputMayBeLost?: boolean;
  onDismiss?: () => void;
};

function Shown({ session = connected, link = live, restored = false, recovery, onReviewHostKey, onLinkNow = () => undefined, onLinkStop = () => undefined, onCloseSession, inputMayBeLost = false, onDismiss = () => undefined }: ShownProps) {
  const cover = offlineCoverFor(session, link);
  return (
    <TerminalOfflineNotice
      state={{ cover, restored, inputMayBeLost, dismissRestored: () => undefined }}
      shown={cover !== null || restored}
      onDismiss={onDismiss}
      session={session}
      recovery={recovery}
      onReviewHostKey={onReviewHostKey}
      onLinkNow={onLinkNow}
      onLinkStop={onLinkStop}
      onCloseSession={onCloseSession}
    />
  );
}

function recoveryOf(overrides: Partial<SessionRecovery> = {}): SessionRecovery {
  return { reconnect: vi.fn(), reconnectBusy: false, reconnectFailed: false, stopReconnecting: vi.fn(), stopBusy: false, ...overrides };
}

function exited({ problem = "", code }: { problem?: string; code: number }): TerminalSession {
  return { ...connected, state: "exited", problem, exited: { code, signal: "", at: "2026-08-14T09:30:00Z" } };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("切れているターミナルの知らせ", () => {
  it("ホスト鍵が変わって接続できなかったときは、鍵を確かめる枠を開くボタンを添える", async () => {
    const onReviewHostKey = vi.fn();
    const { rerender } = render(<Shown session={exited({ problem: "host_key_changed", code: 255 })} recovery={recoveryOf()} onReviewHostKey={onReviewHostKey} />);

    await userEvent.click(screen.getByRole("button", { name: "Review key" }));
    expect(onReviewHostKey).toHaveBeenCalledOnce();

    rerender(<Shown session={exited({ problem: "connection_refused", code: 255 })} recovery={recoveryOf()} />);
    expect(screen.queryByRole("button", { name: "Review key" })).toBeNull();
  });

  it("つながっているあいだは何も出さない", () => {
    render(<Shown />);

    expect(screen.queryByRole("status")).toBeNull();
  });

  it("切れたリンクは、秒読みを毎秒読み上げず、回数が変わったときだけ読み上げる", () => {
    const { rerender } = render(<Shown link={{ phase: "waiting", attempt: 2, seconds: 4 }} />);
    const status = screen.getByRole("status");
    const firstSecond = spokenText(status);

    rerender(<Shown link={{ phase: "waiting", attempt: 2, seconds: 3 }} />);

    expect(status).toHaveTextContent("Connection dropped");
    expect(status).toHaveTextContent("attempt 2 in 3s");
    expect(firstSecond).toContain("Waiting to make attempt 2");
    expect(spokenText(status)).toBe(firstSecond);

    rerender(<Shown link={{ phase: "waiting", attempt: 3, seconds: 2 }} />);

    expect(spokenText(status)).toContain("Waiting to make attempt 3");
  });

  it("待っているあいだは、今すぐつなぐことも、再試行を止めることもできる", async () => {
    const onLinkNow = vi.fn();
    const onLinkStop = vi.fn();
    render(<Shown link={{ phase: "waiting", attempt: 2, seconds: 4 }} onLinkNow={onLinkNow} onLinkStop={onLinkStop} />);

    await userEvent.click(screen.getByRole("button", { name: "Now" }));
    await userEvent.click(screen.getByRole("button", { name: "Stop" }));

    expect(onLinkNow).toHaveBeenCalledOnce();
    expect(onLinkStop).toHaveBeenCalledOnce();
  });

  it("再試行を止めたあとは、つなぎ直すボタンだけを出す", async () => {
    const onLinkNow = vi.fn();
    render(<Shown link={{ phase: "stopped", gone: false }} onLinkNow={onLinkNow} />);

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
    render(<Shown session={reconnecting} />);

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
    render(<Shown session={reconnecting} recovery={{ reconnect: () => undefined, reconnectBusy: false, reconnectFailed: false, stopReconnecting, stopBusy: false }} />);

    await userEvent.click(screen.getByRole("button", { name: "Stop" }));

    expect(stopReconnecting).toHaveBeenCalledOnce();
  });

  it("ネットワークを待っているあいだは、回数を数えない", () => {
    const waiting: TerminalSession = {
      ...connected, state: "reconnecting",
      reconnect: { attempt: 2, limit: 5, retryAt: "2026-10-27T05:00:03Z", problem: "connect_no_network", waitingForNetwork: true },
    };
    render(<Shown session={waiting} />);

    expect(screen.getByRole("status")).toHaveTextContent("Waiting for the network");
    expect(screen.getByRole("status")).not.toHaveTextContent("2/5");
  });

  it("自動再接続をあきらめたあとは、切断されたことと理由を言い、［再接続］と［閉じる］を出し続ける", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const recovery = recoveryOf();
    const onCloseSession = vi.fn();
    render(<Shown session={exited({ problem: "reconnect_exhausted", code: 255 })} recovery={recovery} onCloseSession={onCloseSession} />);

    const status = screen.getByRole("status");
    expect(status).toHaveTextContent("Disconnected");
    expect(status).toHaveTextContent("Could not reconnect");
    // 自動では消さない。
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(screen.getByRole("status")).toHaveTextContent("Disconnected");

    await userEvent.click(screen.getByRole("button", { name: "Reconnect" }));
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(recovery.reconnect).toHaveBeenCalledOnce();
    expect(onCloseSession).toHaveBeenCalledOnce();
  });

  it("［再接続］が断られたら、そう言い、もう一度押せる", () => {
    render(<Shown session={exited({ problem: "reconnect_stopped", code: -1 })} recovery={recoveryOf({ reconnectFailed: true })} onCloseSession={vi.fn()} />);

    expect(screen.getByRole("status")).toHaveTextContent("DisconnectedCould not reconnect");
    expect(screen.getByRole("button", { name: "Reconnect" })).toBeEnabled();
  });

  it("接続を断られて終わったセッションは、つながらないことと理由を言い、切断されたとは言わない", () => {
    render(<Shown session={exited({ problem: "connect_refused", code: -1 })} recovery={recoveryOf()} onCloseSession={vi.fn()} />);

    expect(screen.getByRole("status")).toHaveTextContent("Could not connect");
    expect(screen.getByRole("status")).not.toHaveTextContent("Disconnected");
  });

  it("exit で終わったローカルのシェルは、終わったことだけを言い、［閉じる］だけを出す", () => {
    const { alias: _alias, ...shell } = { ...exited({ code: 0 }), kind: "shell" as const };
    render(<Shown session={shell} recovery={recoveryOf()} onCloseSession={vi.fn()} />);

    expect(screen.getByRole("status")).toHaveTextContent(/^Session ended/);
    expect(screen.getByRole("button", { name: "Close" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Reconnect" })).toBeNull();
  });

  it("sshcエンジンにもう無いセッションは、閉じるだけにする", () => {
    render(<Shown link={{ phase: "stopped", gone: true }} recovery={recoveryOf()} onCloseSession={vi.fn()} />);

    expect(screen.getByRole("status")).toHaveTextContent("The sshc engine no longer has this session");
    expect(screen.queryByRole("button", { name: "Reconnect" })).toBeNull();
  });

  it("つながり直した直後は、つながったと言い、ボタンを出さない", () => {
    render(<Shown restored />);

    expect(screen.getByRole("status")).toHaveTextContent("Connected");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it.each([
    ["つながったことだけを言うときは、短く出す", false, 1_400],
    ["届いていない可能性のある入力のことも言うときは、読めるだけ長く出す", true, 5_000],
  ])("%s", (_, inputMayBeLost, shownMs) => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();
    render(<Shown restored inputMayBeLost={inputMayBeLost} onDismiss={onDismiss} />);
    act(() => { vi.advanceTimersByTime(shownMs - 1); });
    expect(onDismiss).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(onDismiss).toHaveBeenCalledOnce();
  });
});
