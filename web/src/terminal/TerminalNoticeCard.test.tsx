import { act, render, renderHook, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeAndroidBridge } from "../android/fakeAndroidBridge";
import type { TerminalSession } from "../api/terminalSessions";
import { forgetAllDismissedTerminalNotices, forgetDismissedTerminalNotices, useTerminalNoticeDismissal } from "./dismissedTerminalNotices";
import type { NoticeFocus } from "../ui/NoticeFrame";
import { TerminalNoticeCard } from "./TerminalNoticeCard";
import { terminalNoticeFor } from "./terminalNotice";
import type { HostKeyAnswer } from "../shell/useHostKeyAnswer";

afterEach(() => forgetAllDismissedTerminalNotices());

const session: TerminalSession = {
  id: "s1", kind: "ssh", alias: "web-01", workspaceId: "default", title: "web-01", startedAt: "2026-11-02T09:00:00Z", state: "connected", problem: "",
};
// resuming は、前のシェルのプログラムを起動し直せることを、隠せるカードで尋ねるセッションである。
const resuming: TerminalSession = { ...session, resume: { program: "Claude Code", command: "claude --continue" } };
const resumeCard = "Claude Code was running in the previous shell";

type CardOptions = {
  onDismiss?: () => void;
  answers?: HostKeyAnswer;
  focus?: NoticeFocus;
  asksNotificationPermission?: boolean;
  onAnswerPasswordSave?: (save: boolean) => Promise<boolean>;
  onResumeProgram?: (command: string) => void;
};

function renderCard(
  shown: TerminalSession,
  { onDismiss = vi.fn(), answers = { answer: vi.fn(), answering: null }, focus = { take: () => false, giveBack: vi.fn() }, asksNotificationPermission = false, onAnswerPasswordSave, onResumeProgram = vi.fn() }: CardOptions = {},
) {
  const notice = terminalNoticeFor(shown, { phase: "live" }, asksNotificationPermission);
  if (notice === null) throw new Error("no card for this session");
  const notificationPermission = { due: asksNotificationPermission, finish: vi.fn() };
  const view = render(<TerminalNoticeCard notice={notice} session={shown} hostKeyWasRemoved={false} hostKeyAnswer={answers} notificationPermission={notificationPermission} focus={focus} onAnswerPasswordSave={onAnswerPasswordSave} onDismiss={onDismiss} onResumeProgram={onResumeProgram} />);
  return { onDismiss, answers, focus, notificationPermission, view, onResumeProgram };
}

describe("the question about a typed password", () => {
  const asking: TerminalSession = { ...session, passwordSaveQuestion: true };
  const name = "Save this password to the Vault for this connection?";

  it.each([
    ["Save", true],
    ["Don't save", false],
  ])("answers with %s", async (button, save) => {
    const onAnswerPasswordSave = vi.fn(async () => true);
    renderCard(asking, { onAnswerPasswordSave });
    await userEvent.click(screen.getByRole("button", { name: button }));
    expect(onAnswerPasswordSave).toHaveBeenCalledExactlyOnceWith(save);
  });

  it("takes closing it as the same no, since it is asked only once", async () => {
    const onAnswerPasswordSave = vi.fn(async () => true);
    const { onDismiss } = renderCard(asking, { onAnswerPasswordSave });
    await userEvent.click(screen.getByRole("button", { name: "Hide this notice" }));
    expect(onAnswerPasswordSave).toHaveBeenCalledExactlyOnceWith(false);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("stays open and says so when the answer could not be stored", async () => {
    renderCard(asking, { onAnswerPasswordSave: vi.fn(async () => false) });
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    // カードは読み上げの領域ではないので、失敗の文は、それだけで読み上げる。
    expect(within(screen.getByRole("region", { name })).getByRole("alert")).toHaveTextContent("The password could not be saved.");
  });
});

describe("TerminalNoticeCard", () => {
  describe("asking for the notification permission", () => {
    afterEach(() => {
      delete window.sshcAndroid;
    });

    it("asks Android for the permission from the button, and is finished with it", async () => {
      const requestNotificationPermission = vi.fn();
      window.sshcAndroid = fakeAndroidBridge({ notificationPermission: vi.fn(() => "default"), requestNotificationPermission });
      const { notificationPermission } = renderCard(session, { asksNotificationPermission: true });
      expect(screen.getByRole("region", { name: "Get notified when a program is waiting?" })).toBeVisible();

      await userEvent.click(screen.getByRole("button", { name: "Enable notifications" }));

      expect(requestNotificationPermission).toHaveBeenCalledOnce();
      expect(notificationPermission.finish).toHaveBeenCalledOnce();
    });

    it("is finished with it when the person hides the card, without asking Android", async () => {
      const requestNotificationPermission = vi.fn();
      window.sshcAndroid = fakeAndroidBridge({ notificationPermission: vi.fn(() => "default"), requestNotificationPermission });
      const { notificationPermission, onDismiss } = renderCard(session, { asksNotificationPermission: true });

      await userEvent.click(screen.getByRole("button", { name: "Hide this notice" }));

      expect(notificationPermission.finish).toHaveBeenCalledOnce();
      expect(onDismiss).not.toHaveBeenCalled();
      expect(requestNotificationPermission).not.toHaveBeenCalled();
    });
  });

  it("offers to start the previous shell's program again with the command the engine gave", async () => {
    const onResumeProgram = vi.fn();
    renderCard(resuming, { onResumeProgram });
    const card = screen.getByRole("region", { name: resumeCard });
    expect(card).toHaveTextContent("claude --continue");
    await userEvent.click(screen.getByRole("button", { name: "Continue where it left off" }));
    expect(onResumeProgram).toHaveBeenCalledWith("claude --continue");
  });

  it("leaves an Enter pressed on the card itself alone", async () => {
    const onResumeProgram = vi.fn();
    renderCard(resuming, { onResumeProgram, focus: { take: () => true, giveBack: vi.fn() } });
    await userEvent.keyboard("{Enter}");
    expect(onResumeProgram).not.toHaveBeenCalled();
  });

  it("is not a live region, so the strip above is what a screen reader reads", () => {
    renderCard(resuming);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("asks about an unknown host key with its fingerprint, and answers with the fingerprint asked about", async () => {
    const asking: TerminalSession = {
      ...session, state: "connecting",
      hostKeyQuestion: { alias: "web-01", hostName: "10.0.2.15", keyType: "ssh-ed25519", fingerprint: "SHA256:ZncdGvxXvUJOYNkbZuT4Ew" },
    };
    const { answers } = renderCard(asking);
    const card = screen.getByRole("region", { name: "Check the host key of web-01" });
    expect(card).toHaveTextContent("First connection to this host");
    expect(card).toHaveTextContent("ED25519 SHA256:ZncdGvxXvUJOYNkbZuT4Ew");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(answers.answer).toHaveBeenLastCalledWith("SHA256:ZncdGvxXvUJOYNkbZuT4Ew", false);
    await userEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(answers.answer).toHaveBeenLastCalledWith("SHA256:ZncdGvxXvUJOYNkbZuT4Ew", true);
  });

  it("hides with its own button", async () => {
    const { onDismiss } = renderCard(resuming);
    await userEvent.click(screen.getByRole("button", { name: "Hide this notice" }));
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it("takes the focus itself when it appears, not a button an Enter would press", () => {
    renderCard(resuming, { focus: { take: () => true, giveBack: vi.fn() } });
    expect(screen.getByRole("region", { name: resumeCard })).toHaveFocus();
  });

  it("leaves the focus where it is when told not to take it", () => {
    renderCard(resuming);
    expect(screen.getByRole("region", { name: resumeCard })).not.toHaveFocus();
  });

  it("hides with Escape and gives the focus back when it goes away with the focus in it", async () => {
    const giveBack = vi.fn();
    const { onDismiss, view } = renderCard(resuming, { focus: { take: () => true, giveBack } });
    await userEvent.keyboard("{Escape}");
    expect(onDismiss).toHaveBeenCalledOnce();
    view.unmount();
    expect(giveBack).toHaveBeenCalledOnce();
  });

  it("does not take the focus back to give away when the card goes without it", () => {
    const giveBack = vi.fn();
    const { view } = renderCard(resuming, { focus: { take: () => false, giveBack } });
    view.unmount();
    expect(giveBack).not.toHaveBeenCalled();
  });
});

describe("useTerminalNoticeDismissal", () => {
  it("keeps a card hidden when the view is shown again, until the session works again", () => {
    const key = terminalNoticeFor(resuming, { phase: "live" })!.key;
    const first = renderHook(() => useTerminalNoticeDismissal(key));
    act(() => first.result.current.dismiss());
    expect(first.result.current.dismissed).toBe(true);
    first.unmount();

    expect(renderHook(() => useTerminalNoticeDismissal(key)).result.current.dismissed).toBe(true);
    forgetDismissedTerminalNotices(session.id);
    expect(renderHook(() => useTerminalNoticeDismissal(key)).result.current.dismissed).toBe(false);
  });
});
