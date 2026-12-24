import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { TerminalRestoreApi } from "../api/terminalRestore";
import { LanguageProvider } from "../i18n/context";
import { TerminalRestorePrompt } from "./TerminalRestorePrompt";

// withClaudeCode は、前のシェルで Claude Code が会話を続けていたセッションである。
const withClaudeCode = { kind: "ssh", alias: "dunlin", workspaceId: "default", workingDirectory: "~/src", program: "Claude Code" } as const;

function restoreApi(overrides: Partial<TerminalRestoreApi> = {}): TerminalRestoreApi {
  return {
    offer: vi.fn().mockResolvedValue({
      sessions: [
        { kind: "ssh", alias: "edge", workspaceId: "default", workingDirectory: "~/src" },
        { kind: "shell", workspaceId: "default", pinnedTitle: "build" },
        { kind: "shell", workspaceId: "default" },
      ],
    }),
    restore: vi.fn().mockResolvedValue({ opened: 3, failed: 0 }),
    decline: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

function renderPrompt(api: TerminalRestoreApi, onRestored = vi.fn().mockResolvedValue(undefined), host: string | null = null) {
  render(
    <LanguageProvider initial="en">
      <TerminalRestorePrompt api={api} host={host} onRestored={onRestored} />
    </LanguageProvider>,
  );
  return onRestored;
}

describe("TerminalRestorePrompt", () => {
  it("names the offered sessions and where they worked", async () => {
    renderPrompt(restoreApi());
    expect(await screen.findByRole("dialog", { name: "Reopen your last sessions?" })).toBeTruthy();
    expect(screen.getByText("edge")).toBeTruthy();
    expect(screen.getByText("~/src")).toBeTruthy();
    expect(screen.getByText("build")).toBeTruthy();
    expect(screen.getByText("Local shell")).toBeTruthy();
  });

  it("reopens the sessions and refreshes the session list", async () => {
    const api = restoreApi();
    const onRestored = renderPrompt(api);
    fireEvent.click(await screen.findByRole("button", { name: "Reopen" }));
    await waitFor(() => expect(onRestored).toHaveBeenCalled());
    expect(api.restore).toHaveBeenCalledWith({ startPrograms: false });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("offers no choice about programs when no session ran one it can resume", async () => {
    renderPrompt(restoreApi());
    await screen.findByRole("dialog");
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("marks the sessions that ran Claude Code and resumes it by default", async () => {
    const api = restoreApi({ offer: vi.fn().mockResolvedValue({ sessions: [withClaudeCode, { kind: "ssh", alias: "pelican", workspaceId: "default" }] }) });
    renderPrompt(api);
    const choice = await screen.findByRole("checkbox", { name: "Also resume Claude Code in its conversation" });
    expect(choice).toHaveProperty("checked", true);
    expect(screen.getAllByText("Claude Code")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Reopen" }));
    await waitFor(() => expect(api.restore).toHaveBeenCalledWith({ startPrograms: true }));
  });

  it("reopens without resuming Claude Code once the choice is cleared", async () => {
    const api = restoreApi({ offer: vi.fn().mockResolvedValue({ sessions: [withClaudeCode] }) });
    renderPrompt(api);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Also resume Claude Code in its conversation" }));
    fireEvent.click(screen.getByRole("button", { name: "Reopen" }));
    await waitFor(() => expect(api.restore).toHaveBeenCalledWith({ startPrograms: false }));
  });

  it("declining ends the offer without reopening anything", async () => {
    const api = restoreApi();
    const onRestored = renderPrompt(api);
    fireEvent.click(await screen.findByRole("button", { name: "Don't reopen" }));
    await waitFor(() => expect(api.decline).toHaveBeenCalledTimes(1));
    expect(api.restore).not.toHaveBeenCalled();
    expect(onRestored).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  // 質問は画面の読み込みのあとにひとりでに出るので、打ちかけの Enter が届くことがある。
  it("質問が出たときに打ったEnterでは、記録を消さず、開き直しもしない", async () => {
    const api = restoreApi();
    renderPrompt(api);
    const question = await screen.findByRole("dialog");
    expect(question).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(api.decline).not.toHaveBeenCalled();
    expect(api.restore).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("names the run target whose engine stopped", async () => {
    renderPrompt(restoreApi(), undefined, "r100");
    expect(await screen.findByText(/open on r100 before its sshc stopped/)).toBeTruthy();
  });

  it("closing with Escape keeps the offer for the next time the screen loads", async () => {
    const api = restoreApi();
    renderPrompt(api);
    fireEvent.keyDown(await screen.findByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.decline).not.toHaveBeenCalled();
    expect(api.restore).not.toHaveBeenCalled();
  });

  // The offer arrives after the screen has loaded, so the dialog appears on
  // its own; an Escape pressed the moment it shows must still close it.
  it("closes on an Escape pressed as soon as the question appears", async () => {
    const pressed = new Promise<void>((resolve) => {
      const observer = new MutationObserver(() => {
        const dialog = document.querySelector('[role="dialog"]');
        if (dialog === null) return;
        observer.disconnect();
        fireEvent.keyDown(dialog, { key: "Escape" });
        resolve();
      });
      observer.observe(document.body, { childList: true, subtree: true });
    });
    renderPrompt(restoreApi());
    await pressed;

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("asks nothing when there is no offer or it cannot be read", async () => {
    const offer = vi.fn().mockRejectedValue(new Error("engine unavailable"));
    renderPrompt(restoreApi({ offer }));
    await waitFor(() => expect(offer).toHaveBeenCalled());
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the question open with the reason when reopening fails", async () => {
    renderPrompt(restoreApi({ restore: vi.fn().mockRejectedValue(new Error("refused")) }));
    fireEvent.click(await screen.findByRole("button", { name: "Reopen" }));
    expect(await screen.findByRole("alert")).toHaveProperty("textContent", "The sessions could not be reopened.");
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
});
