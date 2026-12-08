import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import { TerminalStatusBanners } from "./TerminalStatusBanners";
import type { StreamLink } from "./streamLink";
import type { SessionRecovery } from "./useSessionRecovery";

const idleRecovery: SessionRecovery = {
  reconnect: () => undefined, reconnectBusy: false, reconnectFailed: false, stopReconnecting: () => undefined, stopBusy: false,
};

const session: TerminalSession = {
  id: "a", kind: "shell", workspaceId: "default", title: "zsh", startedAt: "2026-08-14T09:00:00Z", state: "connected", problem: "",
};

function Banners({ link }: { link: StreamLink }) {
  return <TerminalStatusBanners session={session} problem="" link={link} />;
}

it("says a lost SSH connection ended the session, in red, rather than exit status -1", () => {
  const lost: TerminalSession = {
    ...session, kind: "ssh", alias: "bastion", state: "exited",
    exited: { code: -1, signal: "", at: "2026-10-28T09:00:00Z", connectionLost: true },
  };
  render(<TerminalStatusBanners session={lost} problem="" link={{ phase: "live" }} />);

  const message = screen.getByText("The SSH connection was lost.");
  expect(message).toHaveClass("text-danger");
  expect(screen.queryByText(/status -1/)).toBeNull();
});

// After a dropped connection the reason reconnecting stopped is the ended row itself, with Reconnect beside
// it: one row, not the reason above a row that says the connection was lost.
it("says why an ended session stopped reconnecting once, in its ended row", () => {
  for (const [problem, reason] of [
    ["reconnect_exhausted", "The SSH connection was lost and did not come back within the reconnect attempts."],
    ["reconnect_stopped", "The SSH connection was lost and automatic reconnecting was stopped."],
  ] as const) {
    const ended: TerminalSession = {
      ...session, kind: "ssh", alias: "bastion", state: "exited", problem,
      exited: { code: -1, signal: "", at: "2026-10-28T09:00:00Z", connectionLost: true },
    };
    const { unmount } = render(<TerminalStatusBanners session={ended} problem="" link={{ phase: "live" }} recovery={idleRecovery} />);
    expect(screen.getByRole("alert")).toHaveTextContent(reason);
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.queryByText(/^The SSH connection was lost\.$/)).toBeNull();
    expect(screen.getByRole("button", { name: "Reconnect" })).toBeVisible();
    unmount();
  }
});

it("never shows the engine's unknown exit status as a status", () => {
  const unknown: TerminalSession = { ...session, state: "exited", exited: { code: -1, signal: "", at: "2026-10-28T09:00:00Z" } };
  render(<TerminalStatusBanners session={unknown} problem="" link={{ phase: "live" }} />);
  expect(screen.getByText("The program exited. Its exit status could not be read.")).toBeVisible();
  expect(screen.queryByText(/-1/)).toBeNull();
});

it("shows a clean exit quietly and a failed one in red", () => {
  const exitedWith = (code: number): TerminalSession => ({ ...session, state: "exited", exited: { code, signal: "", at: "2026-10-28T09:00:00Z" } });
  const { rerender } = render(<TerminalStatusBanners session={exitedWith(0)} problem="" link={{ phase: "live" }} />);
  expect(screen.getByText(/exited with status 0/)).toHaveClass("text-ink-muted");

  rerender(<TerminalStatusBanners session={exitedWith(3)} problem="" link={{ phase: "live" }} />);
  expect(screen.getByText(/exited with status 3/)).toHaveClass("text-danger");
});

it("says in red that a session ended as soon as it opened, even with status 0", () => {
  const rightAway: TerminalSession = { ...session, state: "exited", exited: { code: 0, signal: "", at: "2026-08-14T09:00:00.080Z" } };
  render(<TerminalStatusBanners session={rightAway} problem="" link={{ phase: "live" }} />);

  expect(screen.getByText(/exited with status 0 as soon as it started/)).toHaveClass("text-danger");
});

it("types the command that continues the previous shell's program", () => {
  const onResumeProgram = vi.fn();
  const resuming: TerminalSession = { ...session, kind: "ssh", alias: "web-01", resume: { program: "Claude Code", command: "claude --continue" } };
  render(<TerminalStatusBanners session={resuming} problem="" link={{ phase: "live" }} onResumeProgram={onResumeProgram} />);
  expect(screen.getByRole("status")).toHaveTextContent("Claude Code was running in the previous shell");
  screen.getByRole("button", { name: "Continue where it left off" }).click();
  expect(onResumeProgram).toHaveBeenCalledWith("claude --continue");
});

it("leaves out a row something else on the screen says, and keeps the others", () => {
  const reconnecting: TerminalSession = {
    ...session, kind: "ssh", alias: "web-01", state: "reconnecting", problem: "reconnect_failed",
    reconnect: { attempt: 1, limit: 5, retryAt: "2099-01-01T00:00:00Z", problem: "reconnect_failed" },
  };
  render(<TerminalStatusBanners session={reconnecting} problem="" link={{ phase: "live" }} recovery={idleRecovery} hiddenRows={["reconnecting"]} />);

  expect(screen.queryByRole("button", { name: "Stop reconnecting" })).not.toBeInTheDocument();
  expect(screen.getByRole("alert")).toBeVisible();
});

it("says a reconnect waits for a password or code typed in the terminal", () => {
  const awaiting: TerminalSession = {
    ...session, kind: "ssh", alias: "db", state: "reconnecting", awaitingPrompt: true,
    reconnect: { attempt: 2, limit: 5, retryAt: "2026-10-27T05:00:03Z", problem: "reconnect_failed" },
  };
  render(<TerminalStatusBanners session={awaiting} problem="" link={{ phase: "live" }} recovery={idleRecovery} />);

  expect(screen.getByRole("status")).toHaveTextContent("reconnecting 2/5 · waiting for your input in the terminal");
});

it("says a session the engine no longer has cannot be connected again", () => {
  render(<Banners link={{ phase: "stopped", gone: true }} />);

  expect(screen.getByRole("status")).toHaveTextContent("The session no longer exists");
});
