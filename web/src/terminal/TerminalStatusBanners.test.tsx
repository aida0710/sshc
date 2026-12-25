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
  return <TerminalStatusBanners giveBackFocus={() => undefined} session={session} problem="" link={link} />;
}

it("says nothing about an ended session, which the notice over the terminal says once with its actions", () => {
  const lost: TerminalSession = {
    ...session, kind: "ssh", alias: "bastion", state: "exited", problem: "reconnect_exhausted",
    exited: { code: -1, signal: "", at: "2026-10-28T09:00:00Z", connectionLost: true },
  };
  const { container, rerender } = render(<TerminalStatusBanners giveBackFocus={() => undefined} session={lost} problem="" link={{ phase: "live" }} recovery={idleRecovery} />);
  expect(container).toBeEmptyDOMElement();

  rerender(<TerminalStatusBanners giveBackFocus={() => undefined} session={{ ...session, state: "exited", exited: { code: 0, signal: "", at: "2026-10-28T09:00:00Z" } }} problem="" link={{ phase: "live" }} />);
  expect(container).toBeEmptyDOMElement();
});

it("types the command that continues the previous shell's program", () => {
  const onResumeProgram = vi.fn();
  const resuming: TerminalSession = { ...session, kind: "ssh", alias: "web-01", resume: { program: "Claude Code", command: "claude --continue" } };
  render(<TerminalStatusBanners giveBackFocus={() => undefined} session={resuming} problem="" link={{ phase: "live" }} onResumeProgram={onResumeProgram} />);
  expect(screen.getByRole("status")).toHaveTextContent("Claude Code was running in the previous shell");
  screen.getByRole("button", { name: "Continue where it left off" }).click();
  expect(onResumeProgram).toHaveBeenCalledWith("claude --continue");
});

it("leaves out a row something else on the screen says, and keeps the others", () => {
  const reconnecting: TerminalSession = {
    ...session, kind: "ssh", alias: "web-01", state: "reconnecting", problem: "reconnect_failed",
    reconnect: { attempt: 1, limit: 5, retryAt: "2099-01-01T00:00:00Z", problem: "reconnect_failed" },
  };
  render(<TerminalStatusBanners giveBackFocus={() => undefined} session={reconnecting} problem="" link={{ phase: "live" }} recovery={idleRecovery} hiddenRows={["reconnecting"]} />);

  expect(screen.queryByRole("button", { name: "Stop reconnecting" })).not.toBeInTheDocument();
  expect(screen.getByRole("alert")).toBeVisible();
});

it("says a reconnect waits for a password or code typed in the terminal", () => {
  const awaiting: TerminalSession = {
    ...session, kind: "ssh", alias: "db", state: "reconnecting", awaitingPrompt: true,
    reconnect: { attempt: 2, limit: 5, retryAt: "2026-10-27T05:00:03Z", problem: "reconnect_failed" },
  };
  render(<TerminalStatusBanners giveBackFocus={() => undefined} session={awaiting} problem="" link={{ phase: "live" }} recovery={idleRecovery} />);

  expect(screen.getByRole("status")).toHaveTextContent("reconnecting 2/5 · waiting for your input in the terminal");
});

it("leaves a session the engine no longer has to the notice over the terminal", () => {
  const { container } = render(<Banners link={{ phase: "stopped", gone: true }} />);

  expect(container).toBeEmptyDOMElement();
});
