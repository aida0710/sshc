import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import type { TerminalForward, TerminalSession, TerminalSessionList } from "../api/terminalSessions";
import { LanguageProvider } from "../i18n/context";
import { useLocalhostLinkForwarding } from "./useLocalhostLinkForwarding";

function wrapper({ children }: { children: ReactNode }) {
  return <LanguageProvider>{children}</LanguageProvider>;
}

function sshSession(forwards: TerminalForward[] = []): TerminalSession {
  return { id: "s1", kind: "ssh", alias: "mirage", workspaceId: "default", title: "mirage", startedAt: "", state: "connected", problem: "", forwards };
}

function localForward(overrides: Partial<TerminalForward>): TerminalForward {
  return { id: "pf-1", kind: "local", listen: "127.0.0.1:41234", to: "localhost:5173", problem: "", temporary: true, ...overrides };
}

function listWith(forwards: TerminalForward[]): TerminalSessionList {
  return { sessions: [sshSession(forwards)], maxSessions: 8 };
}

// reservedTab は、押したときに開けておくタブの代わりである。
function reservedTab() {
  const tab = { opener: window as Window | null, location: { replace: vi.fn() }, close: vi.fn() };
  vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
  return tab;
}

afterEach(() => vi.restoreAllMocks());

describe("localhost のリンクを転送して開く", () => {
  it("空いたポートへ転送してから、そのポートの localhost で開き、開いたことを知らせる", async () => {
    const tab = reservedTab();
    let answer: (list: TerminalSessionList) => void = () => undefined;
    const api = {
      startTerminalForward: vi.fn(() => new Promise<TerminalSessionList>((resolve) => { answer = resolve; })),
      stopTerminalForward: vi.fn(),
    };
    const onForwardsChanged = vi.fn();
    const { result } = renderHook(() => useLocalhostLinkForwarding({ session: sshSession(), runTarget: undefined, api, onForwardsChanged }), { wrapper });

    act(() => result.current.open("http://localhost:5173/app?tab=1", "forwarded"));
    // 開いたページが空にならないよう、開く前に転送先へつないでみるよう求める。
    expect(api.startTerminalForward).toHaveBeenCalledWith("s1", { kind: "local", listenPort: 0, destination: "localhost:5173" }, { checkDestination: true });
    expect(result.current.notice).toMatchObject({ phase: "forwarding", machine: "mirage", destination: "localhost:5173" });
    expect(tab.opener).toBeNull();

    await act(async () => answer(listWith([localForward({ id: "pf-1", listen: "127.0.0.1:41234" })])));
    expect(tab.location.replace).toHaveBeenCalledWith("http://localhost:41234/app?tab=1");
    expect(result.current.notice).toMatchObject({ phase: "opened", url: "http://localhost:41234/app?tab=1", reused: false });
    expect(onForwardsChanged).toHaveBeenCalled();
  });

  it("同じ転送先へ動いている転送があれば、転送を足さずにそれで開く", () => {
    const tab = reservedTab();
    const api = { startTerminalForward: vi.fn(), stopTerminalForward: vi.fn() };
    const session = sshSession([localForward({ id: "pf-3", listen: "127.0.0.1:40000" })]);
    const { result } = renderHook(() => useLocalhostLinkForwarding({ session, runTarget: undefined, api, onForwardsChanged: undefined }), { wrapper });

    act(() => result.current.open("http://localhost:5173/", "forwarded"));
    expect(api.startTerminalForward).not.toHaveBeenCalled();
    expect(tab.location.replace).toHaveBeenCalledWith("http://localhost:40000/");
    expect(result.current.notice).toMatchObject({ phase: "opened", reused: true });
  });

  it("転送できなければ、開けておいたタブを閉じ、元のリンクは開かずに理由を知らせる", async () => {
    const tab = reservedTab();
    const api = { startTerminalForward: vi.fn().mockRejectedValue(new Error("refused")), stopTerminalForward: vi.fn() };
    const { result } = renderHook(() => useLocalhostLinkForwarding({ session: sshSession(), runTarget: undefined, api, onForwardsChanged: undefined }), { wrapper });

    await act(async () => result.current.open("http://localhost:5173/", "forwarded"));
    expect(tab.close).toHaveBeenCalled();
    expect(tab.location.replace).not.toHaveBeenCalled();
    expect(window.open).toHaveBeenCalledTimes(1);
    expect(result.current.notice).toMatchObject({ phase: "failed", reason: "The forwarding operation could not be completed." });
  });

  it.each([
    ["remote_prohibited", "The host does not allow forwarding."],
    ["destination_refused", "Nothing on the host is listening on this port."],
  ])("接続先が転送先へつながなかった理由（%s）を、開かずに知らせる", async (reason, said) => {
    const tab = reservedTab();
    const refusal = new ApiError("terminal_forward_unreachable", 409, { code: "terminal_forward_unreachable", message: "", reason });
    const api = { startTerminalForward: vi.fn().mockRejectedValue(refusal), stopTerminalForward: vi.fn() };
    const { result } = renderHook(() => useLocalhostLinkForwarding({ session: sshSession(), runTarget: undefined, api, onForwardsChanged: undefined }), { wrapper });

    await act(async () => result.current.open("http://localhost:5173/", "forwarded"));
    expect(tab.close).toHaveBeenCalled();
    expect(tab.location.replace).not.toHaveBeenCalled();
    expect(result.current.notice).toMatchObject({ phase: "failed", reason: said });
  });

  it("転送を待っているあいだに押し直しても、転送は1つだけ始める", async () => {
    reservedTab();
    const api = { startTerminalForward: vi.fn(() => new Promise<TerminalSessionList>(() => undefined)), stopTerminalForward: vi.fn() };
    const { result } = renderHook(() => useLocalhostLinkForwarding({ session: sshSession(), runTarget: undefined, api, onForwardsChanged: undefined }), { wrapper });

    act(() => result.current.open("http://localhost:5173/", "forwarded"));
    act(() => result.current.open("http://localhost:5173/", "forwarded"));
    expect(api.startTerminalForward).toHaveBeenCalledTimes(1);
  });

  it("転送を止めると、今の一覧の同じ待ち受けの転送を止め、知らせを消す", async () => {
    reservedTab();
    const api = {
      startTerminalForward: vi.fn().mockResolvedValue(listWith([localForward({ id: "pf-1", listen: "127.0.0.1:41234" })])),
      stopTerminalForward: vi.fn().mockResolvedValue(listWith([])),
    };
    let session = sshSession();
    const { result, rerender } = renderHook(() => useLocalhostLinkForwarding({ session, runTarget: undefined, api, onForwardsChanged: undefined }), { wrapper });
    await act(async () => result.current.open("http://localhost:5173/", "forwarded"));
    // セッションが接続し直すと、転送の ID は数え直す。止めるのは待ち受けのアドレスが同じ転送である。
    session = sshSession([localForward({ id: "pf-2", listen: "127.0.0.1:41234" })]);
    rerender();

    await act(async () => result.current.stop());
    expect(api.stopTerminalForward).toHaveBeenCalledWith("s1", "pf-2");
    await waitFor(() => expect(result.current.notice).toBeNull());
  });

  it("このマシンのローカルシェルのリンクはそのまま開き、リモートセッションのローカルシェルのリンクは転送する", () => {
    const api = { startTerminalForward: vi.fn(), stopTerminalForward: vi.fn() };
    const { alias: _alias, ...shell } = sshSession();
    const session: TerminalSession = { ...shell, kind: "shell" };
    const here = renderHook(() => useLocalhostLinkForwarding({ session, runTarget: undefined, api, onForwardsChanged: undefined }), { wrapper });
    expect(here.result.current.openingOf("http://localhost:5173/")).toBe("direct");

    reservedTab();
    const there = renderHook(() => useLocalhostLinkForwarding({ session, runTarget: "pelican", api, onForwardsChanged: undefined }), { wrapper });
    expect(there.result.current.openingOf("http://localhost:5173/")).toBe("forward");
    act(() => there.result.current.open("http://localhost:5173/", "forwarded"));
    expect(there.result.current.notice).toMatchObject({ phase: "forwarding", machine: "pelican" });
  });
});
