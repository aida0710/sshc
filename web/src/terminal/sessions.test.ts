import { useEffect } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client";
import type { OpenTerminalSessionResponse, TerminalSession } from "../api/terminalSessions";
import { sessionSlotsLeft, terminalProblemKey, useTerminalSessions, type TerminalSessionsApi, type TerminalSessionsState } from "./sessions";

const list = { sessions: [], maxSessions: 50 };

function api(overrides: Partial<TerminalSessionsApi> = {}): TerminalSessionsApi {
  return {
    terminalSessions: vi.fn().mockResolvedValue(list),
    openTerminalSession: vi.fn(),
    reconnectTerminalSession: vi.fn().mockResolvedValue(list),
    stopTerminalReconnect: vi.fn().mockResolvedValue(list),
    answerTerminalHostKey: vi.fn().mockResolvedValue(list),
    answerTerminalPasswordSave: vi.fn().mockResolvedValue(list),
    closeTerminalSessionWithUndo: vi.fn().mockResolvedValue(list),
    undoCloseTerminalSession: vi.fn().mockResolvedValue(list),
    setTerminalSessionTitle: vi.fn().mockResolvedValue(list),
    moveTerminalSession: vi.fn().mockResolvedValue(list),
    ...overrides,
  };
}

const translate = ((key: string) => key) as never;

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("answerPasswordSave", () => {
  it("sends the answer and takes the list it gets back", async () => {
    const asked = { sessions: [{ id: "a", passwordSaveQuestion: true }], maxSessions: 50 } as never;
    const answerTerminalPasswordSave = vi.fn().mockResolvedValue(list);
    const client = api({ terminalSessions: vi.fn().mockResolvedValue(asked), answerTerminalPasswordSave });
    const { result } = renderHook(() => useTerminalSessions(client, translate));
    await waitFor(() => expect(result.current.sessions).toHaveLength(1));
    await act(async () => {
      expect(await result.current.answerPasswordSave("a", true)).toBe(true);
    });
    expect(answerTerminalPasswordSave).toHaveBeenCalledWith("a", { save: true });
    expect(result.current.sessions).toHaveLength(0);
  });

  it("says false when the answer could not be stored", async () => {
    const refusal = new ApiError("vault_locked", 409, { code: "vault_locked", message: "locked" });
    const client = api({ answerTerminalPasswordSave: vi.fn().mockRejectedValue(refusal) });
    const { result } = renderHook(() => useTerminalSessions(client, translate));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    await act(async () => {
      expect(await result.current.answerPasswordSave("a", true)).toBe(false);
    });
  });

  it("treats a question that is already over as answered", async () => {
    const code = "terminal_no_password_save_question";
    const client = api({ answerTerminalPasswordSave: vi.fn().mockRejectedValue(new ApiError(code, 409, { code, message: "over" })) });
    const { result } = renderHook(() => useTerminalSessions(client, translate));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    await act(async () => {
      expect(await result.current.answerPasswordSave("a", false)).toBe(true);
    });
  });
});

describe("useTerminalSessions", () => {
  it.each(["remote_engine_vault_locked", "remote_engine_incompatible", "remote_engine_unreachable"])(
    "holds the %s refusal apart from the problems of operations and clears it when the next listing succeeds",
    async (code) => {
      const refusal = new ApiError(code, 409, { code, message: "refused" });
      const terminalSessions = vi.fn().mockRejectedValueOnce(refusal).mockResolvedValue(list);
      const client = api({ terminalSessions });
      const { result } = renderHook(() => useTerminalSessions(client, translate));
      await waitFor(() => expect(result.current.loaded).toBe(true));
      expect(result.current.remoteRefusal).toBe(refusal);
      expect(result.current.problem).toBe("");
      await act(async () => { await result.current.refresh(); });
      expect(result.current.remoteRefusal).toBeNull();
    },
  );

  it("holds that opening a session was refused until a listing succeeds", async () => {
    const unreachable = new ApiError("remote_engine_unreachable", 502, null);
    const terminalSessions = vi.fn().mockResolvedValueOnce(list).mockRejectedValueOnce(unreachable).mockRejectedValueOnce(unreachable).mockResolvedValue(list);
    const client = api({ terminalSessions, openTerminalSession: vi.fn().mockRejectedValue(unreachable) });
    const { result } = renderHook(() => useTerminalSessions(client, translate));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    await act(async () => { await result.current.refresh(); });
    expect(result.current.openingRefused).toBe(false);
    await act(async () => { await result.current.open({ kind: "shell" } as never); });
    expect(result.current.openingRefused).toBe(true);
    await act(async () => { await result.current.refresh(); });
    expect(result.current.openingRefused).toBe(true);
    await act(async () => { await result.current.refresh(); });
    expect(result.current.openingRefused).toBe(false);
  });

  it("一覧を断られただけのあいだは、空の一覧を受け取ったものとして渡さず、一度受け取った一覧は、そのあと断られても持ち続ける", async () => {
    const unreachable = new ApiError("remote_engine_unreachable", 502, null);
    const terminalSessions = vi.fn().mockRejectedValueOnce(unreachable).mockResolvedValueOnce(list).mockRejectedValue(unreachable);
    const client = api({ terminalSessions });
    const { result } = renderHook(() => useTerminalSessions(client, translate));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.listReceived).toBe(false);
    await act(async () => { await result.current.refresh(); });
    expect(result.current.listReceived).toBe(true);
    await act(async () => { await result.current.refresh(); });
    expect(result.current.remoteRefusal).toBe(unreachable);
    expect(result.current.listReceived).toBe(true);
  });

  it("does not hold a failure that is not a run target refusal", async () => {
    const terminalSessions = vi.fn().mockRejectedValue(new ApiError("internal_error", 500, null));
    const client = api({ terminalSessions });
    const { result } = renderHook(() => useTerminalSessions(client, translate));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.remoteRefusal).toBeNull();
  });

  it("hands out no session of the previous engine, not even in the render that switches to the next", async () => {
    const listed = (id: string) => ({
      sessions: [{ id, kind: "shell", workspaceId: "default", title: id, startedAt: "2026-10-29T00:00:00Z", state: "connected", problem: "" } as TerminalSession],
      maxSessions: 50,
    });
    const here = api({ terminalSessions: vi.fn().mockResolvedValue(listed("here")) });
    let answerBastion = (_answer: ReturnType<typeof listed>) => {};
    const bastion = api({ terminalSessions: vi.fn(() => new Promise<ReturnType<typeof listed>>((resolve) => { answerBastion = resolve; })) });
    const seen: string[][] = [];
    const { result, rerender } = renderHook(({ client }) => {
      const sessions = useTerminalSessions(client, translate);
      seen.push(sessions.sessions.map((session) => session.id));
      return sessions;
    }, { initialProps: { client: here } });
    await waitFor(() => expect(result.current.sessions.map((session) => session.id)).toEqual(["here"]));

    seen.length = 0;
    rerender({ client: bastion });
    expect(seen[0]).toEqual([]);
    expect(result.current.loaded).toBe(false);
    await act(async () => answerBastion(listed("bastion")));
    expect(result.current.sessions.map((session) => session.id)).toEqual(["bastion"]);
    expect(seen.flat()).not.toContain("here");
  });

  it("does not offer the previous engine's refusal when switching to another engine", async () => {
    const refused = api({ terminalSessions: vi.fn().mockRejectedValue(new ApiError("remote_engine_incompatible", 409, null)) });
    const available = api();
    const offer = vi.fn();
    const { result, rerender } = renderHook(({ client }) => {
      const sessions = useTerminalSessions(client, translate);
      useEffect(() => { if (sessions.remoteRefusal !== null) offer(client); }, [client, sessions.remoteRefusal]);
      return sessions;
    }, { initialProps: { client: refused } });
    await waitFor(() => expect(result.current.remoteRefusal?.code).toBe("remote_engine_incompatible"));
    rerender({ client: available });
    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(offer).toHaveBeenCalledWith(refused);
    expect(offer).not.toHaveBeenCalledWith(available);
    expect(result.current.remoteRefusal).toBeNull();
  });

  it("keeps polling an empty refused list through the engine restart until it recovers", async () => {
    vi.useFakeTimers();
    const terminalSessions = vi.fn()
      .mockRejectedValueOnce(new ApiError("remote_engine_incompatible", 409, null))
      .mockRejectedValueOnce(new ApiError("remote_engine_not_running", 502, null))
      .mockResolvedValue(list);
    const client = api({ terminalSessions });
    const { result } = renderHook(() => useTerminalSessions(client, translate));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(result.current.remoteRefusal?.code).toBe("remote_engine_incompatible");
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
    expect(terminalSessions).toHaveBeenCalledTimes(2);
    expect(result.current.remoteRefusal?.code).toBe("remote_engine_not_running");
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
    expect(terminalSessions).toHaveBeenCalledTimes(3);
    expect(result.current.remoteRefusal).toBeNull();
  });

  it("separates the session limit from a session that could not be opened", async () => {
    const openTerminalSession = vi
      .fn()
      .mockRejectedValueOnce(
        new ApiError("terminal_session_limit", 409, { code: "terminal_session_limit", message: "full" }),
      )
      .mockRejectedValueOnce(
        new ApiError("terminal_start_failed", 500, { code: "terminal_start_failed", message: "refused" }),
      );
    const inlineClient = api({ openTerminalSession });
    const { result } = renderHook(() => useTerminalSessions(inlineClient, translate));
    await waitFor(() => expect(result.current.loaded).toBe(true));

    await act(async () => {
      await result.current.open({ kind: "shell" });
    });
    expect(result.current.problem).toBe("terminal.limitRefused");

    await act(async () => {
      await result.current.open({ kind: "shell" });
    });
    expect(result.current.problem).toBe("terminal.openFailed");
  });

  it.each(["remote_engine_unreachable", "terminal_start_failed"])(
    "says nothing under the next engine when the previous one refuses an open with %s after the switch",
    async (code) => {
      let refuseOpen = (_error: ApiError) => {};
      const bastion = api({ openTerminalSession: vi.fn(() => new Promise<never>((_resolve, reject) => { refuseOpen = reject; })) });
      const here = api();
      const { result, rerender } = renderHook(({ client }) => useTerminalSessions(client, translate), { initialProps: { client: bastion } });
      await waitFor(() => expect(result.current.loaded).toBe(true));
      let opening: Promise<unknown> = Promise.resolve();
      act(() => { opening = result.current.open({ kind: "shell" }); });

      rerender({ client: here });
      await waitFor(() => expect(result.current.loaded).toBe(true));
      await act(async () => {
        refuseOpen(new ApiError(code, 502, null));
        await opening;
      });
      expect(result.current.problem).toBe("");
      expect(result.current.remoteRefusal).toBeNull();
    },
  );

  describe("操作の答えを待つあいだにエンジンを選び直したとき", () => {
    const shell = (id: string): TerminalSession => ({
      id, kind: "shell", workspaceId: "default", title: id, startedAt: "2027-01-02T00:00:00Z", state: "connected", problem: "",
    });
    const listing = (...ids: string[]) => ({ sessions: ids.map(shell), maxSessions: 50 });
    const openedOn = (id: string): OpenTerminalSessionResponse => ({ session: shell(id), streamTicket: "ticket" });

    // heldAnswer は、answer を呼ぶまで届かない答えである。
    function heldAnswer() {
      let answer: () => void = () => {};
      const answered = new Promise<void>((resolve) => { answer = resolve; });
      return { answered, answer };
    }

    it.each<[string, (state: TerminalSessionsState) => Promise<unknown>]>([
      ["開く", (state) => state.open({ kind: "shell" })],
      ["まとめて開く", (state) => state.openEach([{ kind: "shell" }, { kind: "shell" }], () => {})],
      ["閉じる", (state) => state.close("mirage-1")],
      ["すべて閉じる", (state) => state.closeAll()],
    ])("前のエンジンで%s操作の答えが届いても、今のエンジンの一覧はそのまま残る", async (_operation, start) => {
      const { answered, answer } = heldAnswer();
      const mirage = api({
        terminalSessions: vi.fn().mockResolvedValue(listing("mirage-1", "mirage-2")),
        openTerminalSession: vi.fn(async () => { await answered; return openedOn("mirage-3"); }),
        closeTerminalSessionWithUndo: vi.fn(async () => { await answered; return listing("mirage-2"); }),
      });
      const here = api({ terminalSessions: vi.fn().mockResolvedValue(listing("here-1")) });
      const { result, rerender } = renderHook(({ client }) => useTerminalSessions(client, translate), { initialProps: { client: mirage } });
      await waitFor(() => expect(result.current.sessions).toHaveLength(2));
      let operation: Promise<unknown> = Promise.resolve();
      act(() => { operation = start(result.current); });
      rerender({ client: here });
      await waitFor(() => expect(result.current.sessions).toEqual([shell("here-1")]));

      await act(async () => { answer(); await operation; });
      expect(result.current.loaded).toBe(true);
      expect(result.current.sessions).toEqual([shell("here-1")]);
    });

    it("前のエンジンで開けたセッションは開いた人に返し、今のエンジンで開いている途中かどうかは変えない", async () => {
      const onMirage = heldAnswer();
      const mirage = api({ openTerminalSession: vi.fn(async () => { await onMirage.answered; return openedOn("mirage-1"); }) });
      const here = api({ openTerminalSession: vi.fn(() => new Promise<never>(() => {})) });
      const { result, rerender } = renderHook(({ client }) => useTerminalSessions(client, translate), { initialProps: { client: mirage } });
      await waitFor(() => expect(result.current.loaded).toBe(true));
      let opening: Promise<TerminalSession | null> = Promise.resolve(null);
      act(() => { opening = result.current.open({ kind: "shell" }); });
      expect(result.current.opening).toBe(true);

      rerender({ client: here });
      expect(result.current.opening).toBe(false);
      act(() => { void result.current.open({ kind: "shell" }); });
      await act(async () => {
        onMirage.answer();
        expect(await opening).toEqual(shell("mirage-1"));
      });
      expect(result.current.opening).toBe(true);
    });

    it("前のエンジンに開くのを断られても、今のエンジンに断られている理由を出し続ける", async () => {
      const { answered, answer } = heldAnswer();
      const mirage = api({ openTerminalSession: vi.fn(async () => { await answered; throw new ApiError("remote_engine_not_running", 502, null); }) });
      const unreachable = new ApiError("remote_engine_unreachable", 502, null);
      const pelican = api({ terminalSessions: vi.fn().mockRejectedValue(unreachable) });
      const { result, rerender } = renderHook(({ client }) => useTerminalSessions(client, translate), { initialProps: { client: mirage } });
      await waitFor(() => expect(result.current.loaded).toBe(true));
      let opening: Promise<unknown> = Promise.resolve();
      act(() => { opening = result.current.open({ kind: "shell" }); });
      rerender({ client: pelican });
      await waitFor(() => expect(result.current.remoteRefusal).toBe(unreachable));

      await act(async () => { answer(); await opening; });
      expect(result.current.remoteRefusal).toBe(unreachable);
    });
  });

  it("says a run target could not be reached for an open only until its list answers", async () => {
    const unreachable = new ApiError("remote_engine_unreachable", 502, null);
    const client = api({ openTerminalSession: vi.fn().mockRejectedValue(unreachable) });
    const { result } = renderHook(() => useTerminalSessions(client, translate));
    await waitFor(() => expect(result.current.loaded).toBe(true));

    await act(async () => {
      expect(await result.current.open({ kind: "shell" })).toBeNull();
    });
    expect(result.current.remoteRefusal).toBe(unreachable);
    expect(result.current.problem).toBe("");

    await act(async () => { await result.current.refresh(); });
    expect(result.current.remoteRefusal).toBeNull();
    expect(result.current.problem).toBe("");
  });

  it("leaves a run target that could not be reached for a reconnect to the list read next", async () => {
    const client = api({ reconnectTerminalSession: vi.fn().mockRejectedValue(new ApiError("remote_engine_unreachable", 502, null)) });
    const { result } = renderHook(() => useTerminalSessions(client, translate));
    await waitFor(() => expect(result.current.loaded).toBe(true));

    await act(async () => {
      expect(await result.current.reconnect("a")).toBe(false);
    });
    expect(result.current.problem).toBe("");
    expect(result.current.remoteRefusal).toBeNull();
  });

  it("answers a host key question, and says nothing when the question was already answered in the terminal", async () => {
    const answerTerminalHostKey = vi
      .fn()
      .mockResolvedValueOnce(list)
      .mockRejectedValueOnce(new ApiError("terminal_no_host_key_question", 409, { code: "terminal_no_host_key_question", message: "closed" }));
    const terminalSessions = vi.fn().mockResolvedValue(list);
    const inlineClient = api({ answerTerminalHostKey, terminalSessions });
    const { result } = renderHook(() => useTerminalSessions(inlineClient, translate));
    await waitFor(() => expect(result.current.loaded).toBe(true));

    await act(async () => {
      expect(await result.current.answerHostKey("a", "SHA256:offered", true)).toBe(true);
    });
    expect(answerTerminalHostKey).toHaveBeenLastCalledWith("a", { fingerprint: "SHA256:offered", accept: true });

    const listings = terminalSessions.mock.calls.length;
    await act(async () => {
      expect(await result.current.answerHostKey("a", "SHA256:offered", false)).toBe(false);
    });
    expect(result.current.problem).toBe("");
    expect(terminalSessions.mock.calls.length).toBeGreaterThan(listings);
  });

  it("stays busy until every parallel session open has finished", async () => {
    let resolveFirst: (value: OpenTerminalSessionResponse) => void = () => undefined;
    let resolveSecond: (value: OpenTerminalSessionResponse) => void = () => undefined;
    const first = new Promise<OpenTerminalSessionResponse>((resolve) => { resolveFirst = resolve; });
    const second = new Promise<OpenTerminalSessionResponse>((resolve) => { resolveSecond = resolve; });
    const openTerminalSession = vi.fn()
      .mockReturnValueOnce(first)
      .mockReturnValueOnce(second);
    const inlineClient = api({ openTerminalSession });
    const { result } = renderHook(() => useTerminalSessions(inlineClient, translate));
    await waitFor(() => expect(result.current.loaded).toBe(true));

    let firstOpen: Promise<unknown> = Promise.resolve();
    let secondOpen: Promise<unknown> = Promise.resolve();
    act(() => {
      firstOpen = result.current.open({ kind: "shell" });
      secondOpen = result.current.open({ kind: "shell" });
    });
    await waitFor(() => expect(openTerminalSession).toHaveBeenCalledTimes(2));
    expect(result.current.busy).toBe(true);

    await act(async () => {
      resolveFirst({
        session: {
          id: "first", kind: "shell", workspaceId: "default", title: "first", startedAt: "2026-09-04T00:00:00Z",
          state: "connected", problem: "",
        },
        streamTicket: "first-ticket",
      });
      await firstOpen;
    });
    expect(result.current.busy).toBe(true);

    await act(async () => {
      resolveSecond({
        session: {
          id: "second", kind: "shell", workspaceId: "default", title: "second", startedAt: "2026-09-04T00:00:01Z",
          state: "connected", problem: "",
        },
        streamTicket: "second-ticket",
      });
      await secondOpen;
    });
    expect(result.current.busy).toBe(false);
  });

  it("keeps an opened session listed when a close answered before the session existed", async () => {
    const existing = {
      id: "old", kind: "shell", workspaceId: "default", title: "bash", startedAt: "2026-09-30T00:00:00Z", state: "connected", problem: "",
    } as const;
    const opened = {
      id: "new", kind: "shell", workspaceId: "default", title: "zsh", startedAt: "2026-09-30T00:00:01Z", state: "connected", problem: "",
    } as const;
    const pendingRead = new Promise(() => undefined);
    const terminalSessions = vi.fn()
      .mockResolvedValueOnce({ sessions: [existing], maxSessions: 50 })
      .mockReturnValue(pendingRead);
    let create: (value: unknown) => void = () => undefined;
    const openTerminalSession = vi.fn(() => new Promise((resolve) => { create = resolve; }));
    let answerClose: (value: unknown) => void = () => undefined;
    const closeTerminalSessionWithUndo = vi.fn(() => new Promise((resolve) => { answerClose = resolve; }));
    const client = api({ terminalSessions, openTerminalSession, closeTerminalSessionWithUndo } as never);
    const { result } = renderHook(() => useTerminalSessions(client, translate));
    await waitFor(() => expect(result.current.sessions).toEqual([existing]));

    act(() => {
      void result.current.open({ kind: "shell" });
      void result.current.close("old");
    });
    await waitFor(() => expect(closeTerminalSessionWithUndo).toHaveBeenCalledTimes(1));
    await act(async () => { create({ session: opened, streamTicket: "ticket" }); });
    expect(result.current.sessions).toEqual([existing, opened]);

    // The engine listed the sessions for this close before it created the new one.
    await act(async () => { answerClose({ sessions: [], maxSessions: 50 }); });

    expect(result.current.sessions.map((session) => session.id)).toContain("new");
  });

  it("hands back an opened session, already listed, while the list is still being read again", async () => {
    const opened = {
      id: "new", kind: "shell", workspaceId: "default", title: "zsh", startedAt: "2026-09-30T00:00:00Z", state: "connected", problem: "",
    } as const;
    const terminalSessions = vi.fn()
      .mockResolvedValueOnce(list)
      .mockReturnValue(new Promise(() => undefined));
    const openTerminalSession = vi.fn().mockResolvedValue({ session: opened, streamTicket: "ticket" });
    const client = api({ terminalSessions, openTerminalSession });
    const { result } = renderHook(() => useTerminalSessions(client, translate));
    await waitFor(() => expect(result.current.loaded).toBe(true));

    let handedBack: unknown = null;
    act(() => {
      void result.current.open({ kind: "shell" }).then((session) => { handedBack = session; });
    });

    await waitFor(() => expect(handedBack).toEqual(opened));
    expect(result.current.sessions).toEqual([opened]);
    expect(terminalSessions).toHaveBeenCalledTimes(2);
  });

  it("keeps an opened session listed when the list cannot be read afterwards", async () => {
    const opened = {
      id: "new", kind: "shell", workspaceId: "default", title: "zsh", startedAt: "2026-09-30T00:00:00Z", state: "connected", problem: "",
    } as const;
    const terminalSessions = vi.fn()
      .mockResolvedValueOnce(list)
      .mockRejectedValue(new Error("offline"));
    const openTerminalSession = vi.fn().mockResolvedValue({ session: opened, streamTicket: "ticket" });
    const client = api({ terminalSessions, openTerminalSession });
    const { result } = renderHook(() => useTerminalSessions(client, translate));
    await waitFor(() => expect(result.current.loaded).toBe(true));

    await act(async () => {
      await result.current.open({ kind: "shell" });
    });

    expect(result.current.sessions).toEqual([opened]);
  });

  it("reports a finished load even when the list could not be read", async () => {
    const terminalSessions = vi.fn().mockRejectedValue(new Error("offline"));
    const inlineClient = api({ terminalSessions });
    const { result } = renderHook(() => useTerminalSessions(inlineClient, translate));

    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(result.current.sessions).toEqual([]);
  });

  it("reads nothing until it is allowed to", async () => {
    const terminalSessions = vi.fn().mockResolvedValue(list);
    const client = api({ terminalSessions });
    const { result, rerender } = renderHook(
      ({ enabled }) => useTerminalSessions(client, translate, enabled),
      { initialProps: { enabled: false } },
    );

    expect(terminalSessions).not.toHaveBeenCalled();
    expect(result.current.loaded).toBe(false);

    rerender({ enabled: true });

    await waitFor(() => expect(result.current.loaded).toBe(true));
    expect(terminalSessions).toHaveBeenCalled();
  });

  it("reads an empty list again while the page is shown, so a session opened in another browser appears", async () => {
    vi.useFakeTimers();
    const opened = {
      id: "a", kind: "shell", workspaceId: "default", title: "shell",
      startedAt: "2026-11-01T13:33:52Z", state: "connected", problem: "",
    } as const;
    const terminalSessions = vi.fn().mockResolvedValueOnce(list).mockResolvedValue({ sessions: [opened], maxSessions: 50 });
    const client = api({ terminalSessions });
    const { result } = renderHook(() => useTerminalSessions(client, translate));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(result.current.sessions).toEqual([]);

    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
    expect(result.current.sessions).toEqual([opened]);
  });

  it("does not read an empty list while the page is hidden", async () => {
    vi.useFakeTimers();
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const terminalSessions = vi.fn().mockResolvedValue(list);
    const client = api({ terminalSessions });
    renderHook(() => useTerminalSessions(client, translate));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    const first = terminalSessions.mock.calls.length;

    await act(async () => { await vi.advanceTimersByTimeAsync(6_000); });
    expect(terminalSessions).toHaveBeenCalledTimes(first);
  });

  it("continues polling hidden sessions so background agent signals can be observed", async () => {
    vi.useFakeTimers();
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    const connected = {
      id: "a", kind: "ssh", workspaceId: "default", alias: "orchid", title: "orchid",
      startedAt: "2026-08-29T01:00:00Z", state: "connected", problem: "",
    } as const;
    const terminalSessions = vi.fn().mockResolvedValue({ sessions: [connected], maxSessions: 50 });
    const inlineClient = api({ terminalSessions });
    const { result } = renderHook(() => useTerminalSessions(inlineClient, translate));

    await act(async () => {
      vi.runAllTicks();
      await Promise.resolve();
    });
    expect(result.current.sessions).toEqual([connected]);
    const beforeInterval = terminalSessions.mock.calls.length;

    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
    expect(terminalSessions.mock.calls.length).toBeGreaterThan(beforeInterval);
  });

  it("does not let an older refresh overwrite a newer session limit", async () => {
    let resolveInitial: (value: typeof list) => void = () => undefined;
    const initial = new Promise<typeof list>((resolve) => {
      resolveInitial = resolve;
    });
    const terminalSessions = vi
      .fn()
      .mockReturnValueOnce(initial)
      .mockResolvedValueOnce({ sessions: [], maxSessions: 1 });
    const inlineClient = api({ terminalSessions });
    const { result } = renderHook(() => useTerminalSessions(inlineClient, translate));

    await waitFor(() => expect(terminalSessions).toHaveBeenCalledTimes(1));
    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.maxSessions).toBe(1);

    await act(async () => {
      resolveInitial({ sessions: [], maxSessions: 50 });
      await initial;
    });
    expect(result.current.maxSessions).toBe(1);
  });

  it("does not let an in-flight refresh resurrect a session after close", async () => {
    const connected = {
      id: "a", kind: "ssh", workspaceId: "default", alias: "bastion", title: "bastion",
      startedAt: "2026-08-26T01:00:00Z", state: "connected", problem: "",
    } as const;
    const beforeClose = { sessions: [connected], maxSessions: 50 };
    let resolveStale: (value: typeof beforeClose) => void = () => undefined;
    const stale = new Promise<typeof beforeClose>((resolve) => { resolveStale = resolve; });
    const terminalSessions = vi.fn()
      .mockResolvedValueOnce(beforeClose)
      .mockReturnValueOnce(stale);
    const closeTerminalSessionWithUndo = vi.fn().mockResolvedValue({ sessions: [], maxSessions: 50 });
    const client = api({ terminalSessions, closeTerminalSessionWithUndo });
    const { result } = renderHook(() => useTerminalSessions(client, translate));
    await waitFor(() => expect(result.current.sessions).toEqual([connected]));

    let pendingRefresh: Promise<void> = Promise.resolve();
    act(() => { pendingRefresh = result.current.refresh(); });
    await waitFor(() => expect(terminalSessions).toHaveBeenCalledTimes(2));
    await act(async () => { await result.current.close("a"); });
    expect(result.current.sessions).toEqual([]);

    await act(async () => {
      resolveStale(beforeClose);
      await pendingRefresh;
    });
    expect(result.current.sessions).toEqual([]);
  });

  it("does not let parallel mutation responses resurrect a session", async () => {
    const first = {
      id: "a", kind: "ssh", workspaceId: "default", alias: "first", title: "first",
      startedAt: "2026-09-04T01:00:00Z", state: "connected", problem: "",
    } as const;
    const second = {
      id: "b", kind: "ssh", workspaceId: "default", alias: "second", title: "second",
      startedAt: "2026-09-04T01:00:01Z", state: "connected", problem: "",
    } as const;
    const initial = { sessions: [first, second], maxSessions: 50 };
    let resolveFirst: (value: { sessions: [typeof second]; maxSessions: number }) => void = () => undefined;
    let resolveSecond: (value: typeof list) => void = () => undefined;
    const firstClose = new Promise<{ sessions: [typeof second]; maxSessions: number }>((resolve) => {
      resolveFirst = resolve;
    });
    const secondClose = new Promise<typeof list>((resolve) => { resolveSecond = resolve; });
    const terminalSessions = vi.fn()
      .mockResolvedValueOnce(initial)
      .mockResolvedValue(list);
    const closeTerminalSessionWithUndo = vi.fn()
      .mockReturnValueOnce(firstClose)
      .mockReturnValueOnce(secondClose);
    const client = api({ terminalSessions, closeTerminalSessionWithUndo });
    const { result } = renderHook(() => useTerminalSessions(client, translate));
    await waitFor(() => expect(result.current.sessions).toEqual([first, second]));

    let closingFirst: Promise<unknown> = Promise.resolve();
    let closingSecond: Promise<unknown> = Promise.resolve();
    act(() => {
      closingFirst = result.current.close("a");
      closingSecond = result.current.close("b");
    });
    resolveSecond(list);
    await act(async () => { await closingSecond; });
    expect(result.current.sessions).toEqual([]);

    // The older response arrives last with b still present. It is rejected and
    // followed by an authoritative list read instead of reviving b locally.
    resolveFirst({ sessions: [second], maxSessions: 50 });
    await act(async () => { await closingFirst; });

    expect(result.current.sessions).toEqual([]);
    expect(terminalSessions).toHaveBeenCalledTimes(2);
  });

  it("does not let an older close response erase a session opened afterwards", async () => {
    const first = {
      id: "a", kind: "ssh", workspaceId: "default", alias: "first", title: "first",
      startedAt: "2026-09-04T01:00:00Z", state: "connected", problem: "",
    } as const;
    const opened = {
      id: "b", kind: "shell", workspaceId: "default", title: "second",
      startedAt: "2026-09-04T01:00:01Z", state: "connected", problem: "",
    } as const;
    let resolveClose: (value: typeof list) => void = () => undefined;
    const closingResponse = new Promise<typeof list>((resolve) => { resolveClose = resolve; });
    const terminalSessions = vi.fn()
      .mockResolvedValueOnce({ sessions: [first], maxSessions: 50 })
      .mockResolvedValue({ sessions: [opened], maxSessions: 50 });
    const client = api({
      terminalSessions,
      closeTerminalSessionWithUndo: vi.fn(() => closingResponse),
      openTerminalSession: vi.fn(async () => ({ session: opened, streamTicket: "ticket-b" })),
    });
    const { result } = renderHook(() => useTerminalSessions(client, translate));
    await waitFor(() => expect(result.current.sessions).toEqual([first]));

    let closing: Promise<unknown> = Promise.resolve();
    act(() => { closing = result.current.close("a"); });
    await act(async () => { await result.current.open({ kind: "shell" }); });
    expect(result.current.sessions).toEqual([opened]);

    resolveClose(list);
    await act(async () => { await closing; });

    expect(result.current.sessions).toEqual([opened]);
    expect(terminalSessions).toHaveBeenCalledTimes(3);
  });

  // 理由は、名前を打った欄が出す（SessionList）。一覧の知らせにも出すと、同じことが2か所に出る。
  it("answers that a rename was refused, keeping the list it had and leaving the list's problem alone", async () => {
    const setTerminalSessionTitle = vi.fn().mockRejectedValue(
      new ApiError("invalid_terminal_title", 400, { code: "invalid_terminal_title", message: "no" }),
    );
    const inlineClient = api({ setTerminalSessionTitle });
    const { result } = renderHook(() => useTerminalSessions(inlineClient, translate));
    await waitFor(() => expect(result.current.loaded).toBe(true));

    let outcome = true;
    await act(async () => {
      outcome = await result.current.rename("a", "  ");
    });

    expect(outcome).toBe(false);
    expect(result.current.problem).toBe("");
  });

  describe("moveSession", () => {
    const shell = (id: string): TerminalSession => ({
      id, kind: "shell", workspaceId: "default", title: id, startedAt: "2026-11-15T00:00:00Z", state: "connected", problem: "",
    });
    const opened = { sessions: [shell("a"), shell("b"), shell("c")], maxSessions: 50 };
    const ids = (sessions: readonly TerminalSession[]) => sessions.map((session) => session.id);

    // リモートセッションの答えは SSH 越しに届くので、待つと落とした行が一度元の場所へ戻って見える。
    it("shows the session in its new place before the engine answers, then takes the engine's list", async () => {
      let answer: (listed: typeof opened) => void = () => undefined;
      const moveTerminalSession = vi.fn().mockReturnValue(new Promise<typeof opened>((resolve) => { answer = resolve; }));
      const client = api({ terminalSessions: vi.fn().mockResolvedValue(opened), moveTerminalSession });
      const { result } = renderHook(() => useTerminalSessions(client, translate));
      await waitFor(() => expect(ids(result.current.sessions)).toEqual(["a", "b", "c"]));

      let moved: Promise<boolean> = Promise.resolve(false);
      act(() => { moved = result.current.moveSession("c", { workspaceId: "default", beforeId: "a" }); });

      expect(ids(result.current.sessions)).toEqual(["c", "a", "b"]);
      expect(moveTerminalSession).toHaveBeenCalledWith("c", { workspaceId: "default", beforeId: "a" });
      await act(async () => {
        answer({ sessions: [shell("c"), shell("b"), shell("a")], maxSessions: 50 });
        await moved;
      });
      expect(ids(result.current.sessions)).toEqual(["c", "b", "a"]);
    });

    it("goes back to the engine's order and says so when the move is refused", async () => {
      const refusal = new ApiError("terminal_session_not_found", 404, { code: "terminal_session_not_found", message: "gone" });
      const client = api({ terminalSessions: vi.fn().mockResolvedValue(opened), moveTerminalSession: vi.fn().mockRejectedValue(refusal) });
      const { result } = renderHook(() => useTerminalSessions(client, translate));
      await waitFor(() => expect(ids(result.current.sessions)).toEqual(["a", "b", "c"]));

      let outcome = true;
      await act(async () => { outcome = await result.current.moveSession("c", { workspaceId: "default", beforeId: "a" }); });

      expect(outcome).toBe(false);
      expect(ids(result.current.sessions)).toEqual(["a", "b", "c"]);
      expect(result.current.problem).toBe("workspace.moveFailed");
    });
  });

  it("reconnects the same retained session and adopts the returned state", async () => {
    const connected = {
      id: "a", kind: "ssh", workspaceId: "default", alias: "bastion", title: "bastion",
      startedAt: "2026-08-26T01:00:00Z", state: "connected", problem: "",
    } as const;
    const reconnectTerminalSession = vi.fn().mockResolvedValue({ sessions: [connected], maxSessions: 50 });
    const client = api({ reconnectTerminalSession });
    const { result } = renderHook(() => useTerminalSessions(client, translate));
    await waitFor(() => expect(result.current.loaded).toBe(true));

    let outcome = false;
    await act(async () => {
      outcome = await result.current.reconnect("a");
    });

    expect(outcome).toBe(true);
    expect(reconnectTerminalSession).toHaveBeenCalledWith("a");
    expect(result.current.sessions).toEqual([connected]);
  });

  it("reports a refused explicit reconnect and refreshes the retained state", async () => {
    const terminalSessions = vi.fn().mockResolvedValue(list);
    const reconnectTerminalSession = vi.fn().mockRejectedValue(
      new ApiError("host_key_changed", 422, { code: "host_key_changed", message: "changed" }),
    );
    const client = api({ terminalSessions, reconnectTerminalSession });
    const { result } = renderHook(() => useTerminalSessions(client, translate));
    await waitFor(() => expect(result.current.loaded).toBe(true));

    let outcome = true;
    await act(async () => {
      outcome = await result.current.reconnect("a");
    });

    expect(outcome).toBe(false);
    expect(result.current.problem).toBe("terminal.hostKeyChanged");
    expect(terminalSessions).toHaveBeenCalledTimes(2);
  });
  it("names why a connection the configuration does not allow was refused", async () => {
    const openTerminalSession = vi.fn().mockRejectedValue(
      new ApiError("jump_depth_exceeded", 422, { code: "jump_depth_exceeded", message: "no" }),
    );
    const inlineClient = api({ openTerminalSession });
    const { result } = renderHook(() => useTerminalSessions(inlineClient, translate));
    await waitFor(() => expect(result.current.loaded).toBe(true));

    await act(async () => {
      await result.current.open({ kind: "ssh", alias: "jump" });
    });
    expect(result.current.problem).toBe("terminal.jumpDepthExceeded");
  });

  it("falls back to the plain refusal for a code it does not know", async () => {
    const openTerminalSession = vi.fn().mockRejectedValue(
      new ApiError("something_new", 500, { code: "something_new", message: "no" }),
    );
    const inlineClient = api({ openTerminalSession });
    const { result } = renderHook(() => useTerminalSessions(inlineClient, translate));
    await waitFor(() => expect(result.current.loaded).toBe(true));

    await act(async () => {
      await result.current.open({ kind: "ssh", alias: "jump" });
    });
    expect(result.current.problem).toBe("terminal.openFailed");
  });

  it("closes every session once, and hands back the ones the engine keeps to undo", async () => {
    const server = [
      { id: "a", live: true },
      { id: "b", live: true },
    ];
    const held: string[] = [];
    const listing = () => ({
      sessions: server.map(({ id }) => ({ id })) as never,
      // 前に1つずつ閉じたものも載る。
      closed: [{ id: "earlier", title: "earlier", undoSeconds: 30 }, ...held.map((id) => ({ id, title: id, undoSeconds: 30 }))],
      maxSessions: 50,
    });
    const closeTerminalSessionWithUndo = vi.fn(async (id: string) => {
      const found = server.find((session) => session.id === id);
      if (found === undefined) return listing();
      server.splice(server.indexOf(found), 1);
      held.push(id);
      return listing();
    });
    const client = api({ terminalSessions: vi.fn(async () => listing()), closeTerminalSessionWithUndo });
    const { result } = renderHook(() => useTerminalSessions(client, translate));
    await waitFor(() => expect(result.current.sessions).toHaveLength(2));

    let closedHere: { id: string }[] = [];
    await act(async () => {
      closedHere = await result.current.closeAll();
    });

    expect(closeTerminalSessionWithUndo).toHaveBeenCalledTimes(2);
    expect(closedHere.map((closed) => closed.id)).toEqual(["a", "b"]);
    expect(result.current.sessions).toEqual([]);
    expect(result.current.problem).toBe("");
  });

  it("does not call a close a failure when the session was already gone", async () => {
    const one = [{ id: "a" }] as never;
    const terminalSessions = vi.fn()
      .mockResolvedValueOnce({ sessions: one, maxSessions: 50 })
      .mockResolvedValue(list);
    const closeTerminalSessionWithUndo = vi.fn().mockRejectedValue(
      new ApiError("terminal_session_not_found", 404, { code: "terminal_session_not_found", message: "gone" }),
    );
    const client = api({ terminalSessions, closeTerminalSessionWithUndo });
    const { result } = renderHook(() => useTerminalSessions(client, translate));
    await waitFor(() => expect(result.current.sessions).toHaveLength(1));

    await act(async () => {
      await result.current.closeAll();
    });

    expect(closeTerminalSessionWithUndo).toHaveBeenCalledTimes(1);
    expect(result.current.sessions).toEqual([]);
    expect(result.current.problem).toBe("");
  });

  it("says so when one of them refuses to close", async () => {
    const one = [{ id: "a" }] as never;
    const client = api({
      terminalSessions: vi.fn().mockResolvedValue({ sessions: one, maxSessions: 50 }),
      closeTerminalSessionWithUndo: vi.fn().mockRejectedValue(new Error("refused")),
    });
    const { result } = renderHook(() => useTerminalSessions(client, translate));
    await waitFor(() => expect(result.current.sessions).toHaveLength(1));

    await act(async () => {
      await result.current.closeAll();
    });

    expect(result.current.problem).toBe("terminal.closeFailed");
    expect(result.current.sessions).toHaveLength(1);
  });
});

describe("closing a session that can be brought back", () => {
  const session = {
    id: "a", kind: "ssh", workspaceId: "default", alias: "pelican", title: "pelican",
    startedAt: "2026-12-08T09:00:00Z", state: "connected", problem: "",
  } as const;

  it("says the close can be undone, and until when, when the engine keeps the session", async () => {
    vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    const closeTerminalSessionWithUndo = vi.fn().mockResolvedValue({
      sessions: [], maxSessions: 50, closed: [{ id: "a", title: "pelican", undoSeconds: 30 }],
    });
    const client = api({ terminalSessions: vi.fn().mockResolvedValue({ sessions: [session], maxSessions: 50 }), closeTerminalSessionWithUndo });
    const { result } = renderHook(() => useTerminalSessions(client, translate));
    await waitFor(() => expect(result.current.sessions).toHaveLength(1));

    let closed: unknown;
    await act(async () => { closed = await result.current.close("a"); });

    expect(closed).toEqual({ kind: "undoable", closed: { id: "a", title: "pelican", undoUntil: 1_030_000 } });
    expect(result.current.sessions).toEqual([]);
    expect(result.current.closed).toEqual([{ id: "a", title: "pelican", undoUntil: 1_030_000 }]);
  });

  it("says the session stopped at once when the engine keeps nothing", async () => {
    const client = api({ terminalSessions: vi.fn().mockResolvedValue({ sessions: [session], maxSessions: 50 }) });
    const { result } = renderHook(() => useTerminalSessions(client, translate));
    await waitFor(() => expect(result.current.sessions).toHaveLength(1));

    let closed: unknown;
    await act(async () => { closed = await result.current.close("a"); });

    expect(closed).toEqual({ kind: "closed" });
    expect(result.current.closed).toEqual([]);
  });

  it("takes the list with the session back when the undo is accepted", async () => {
    const undoCloseTerminalSession = vi.fn().mockResolvedValue({ sessions: [session], maxSessions: 50 });
    const client = api({
      terminalSessions: vi.fn().mockResolvedValue({ sessions: [], maxSessions: 50, closed: [{ id: "a", title: "pelican", undoSeconds: 12 }] }),
      undoCloseTerminalSession,
    });
    const { result } = renderHook(() => useTerminalSessions(client, translate));
    await waitFor(() => expect(result.current.closed).toHaveLength(1));

    let undone: unknown;
    await act(async () => { undone = await result.current.undoClose("a"); });

    expect(undone).toBe("restored");
    expect(undoCloseTerminalSession).toHaveBeenCalledWith("a");
    expect(result.current.sessions).toEqual([session]);
    expect(result.current.closed).toEqual([]);
  });

  it.each([
    { code: "terminal_close_not_undoable", status: 404, said: "terminal.undoCloseExpired", outcome: "expired" },
    { code: "terminal_session_limit", status: 409, said: "terminal.undoCloseLimit", outcome: "failed" },
  ])("says why the undo was refused and whether it can be asked again ($code)", async ({ code, status, said, outcome }) => {
    const client = api({
      terminalSessions: vi.fn().mockResolvedValue({ sessions: [], maxSessions: 50, closed: [{ id: "a", title: "pelican", undoSeconds: 1 }] }),
      undoCloseTerminalSession: vi.fn().mockRejectedValue(new ApiError(code, status, { code, message: "refused" })),
    });
    const { result } = renderHook(() => useTerminalSessions(client, translate));
    await waitFor(() => expect(result.current.closed).toHaveLength(1));

    let undone: unknown;
    await act(async () => { undone = await result.current.undoClose("a"); });

    expect(undone).toBe(outcome);
    expect(result.current.problem).toBe(said);
  });

  it("エンジンに届かなかった取り消しは、もう一度頼める失敗になる", async () => {
    const client = api({
      terminalSessions: vi.fn().mockResolvedValue({ sessions: [], maxSessions: 50, closed: [{ id: "a", title: "pelican", undoSeconds: 12 }] }),
      undoCloseTerminalSession: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
    });
    const { result } = renderHook(() => useTerminalSessions(client, translate));
    await waitFor(() => expect(result.current.closed).toHaveLength(1));

    let undone: unknown;
    await act(async () => { undone = await result.current.undoClose("a"); });

    expect(undone).toBe("failed");
    expect(result.current.problem).toBe("terminal.undoCloseFailed");
    expect(result.current.closed).toHaveLength(1);
  });
});

describe("openEach", () => {
  // namingTranslate shows what a message says about whom, so a test can tell which connections a problem names.
  const namingTranslate = ((key: string, params?: Record<string, string>) =>
    params === undefined ? key : `${key}: ${params.names} (${params.reason})`) as never;
  const opened = (id: string) => ({ session: { id, kind: "ssh", alias: id } }) as unknown as OpenTerminalSessionResponse;
  const refusal = (code: string) => new ApiError(code, 409, { code, message: "refused" });

  it("opens one session for each request in turn and hands each over as it opens", async () => {
    const openTerminalSession = vi.fn(async (request: { alias?: string }) => opened(request.alias ?? ""));
    const client = api({ openTerminalSession });
    const { result } = renderHook(() => useTerminalSessions(client, namingTranslate));
    await waitFor(() => expect(result.current.loaded).toBe(true));
    const handed: string[] = [];

    await act(async () => {
      const refused = await result.current.openEach(
        [{ kind: "ssh", alias: "web" }, { kind: "ssh", alias: "db" }],
        (session) => handed.push(session.id),
      );
      expect(refused).toEqual([]);
    });

    expect(openTerminalSession.mock.calls.map(([request]) => request.alias)).toEqual(["web", "db"]);
    expect(handed).toEqual(["web", "db"]);
    expect(result.current.problem).toBe("");
  });

  it("names every connection it could not open in one problem, by the reason", async () => {
    const openTerminalSession = vi.fn()
      .mockRejectedValueOnce(refusal("alias_unresolvable"))
      .mockResolvedValueOnce(opened("db"))
      .mockRejectedValueOnce(refusal("alias_unresolvable"));
    const client = api({ openTerminalSession });
    const { result } = renderHook(() => useTerminalSessions(client, namingTranslate));
    await waitFor(() => expect(result.current.loaded).toBe(true));

    await act(async () => {
      await result.current.openEach(
        [{ kind: "ssh", alias: "web" }, { kind: "ssh", alias: "db" }, { kind: "ssh", alias: "cache" }],
        () => undefined,
      );
    });

    expect(result.current.problem).toBe("terminal.openFailedFor: web, cache (terminal.unresolvable)");
  });

  it("stops at the session limit and names the connections left unopened", async () => {
    const openTerminalSession = vi.fn()
      .mockResolvedValueOnce(opened("web"))
      .mockRejectedValueOnce(refusal("terminal_session_limit"));
    const client = api({ openTerminalSession });
    const { result } = renderHook(() => useTerminalSessions(client, namingTranslate));
    await waitFor(() => expect(result.current.loaded).toBe(true));

    await act(async () => {
      await result.current.openEach(
        [{ kind: "ssh", alias: "web" }, { kind: "ssh", alias: "db" }, { kind: "ssh", alias: "cache" }],
        () => undefined,
      );
    });

    expect(openTerminalSession).toHaveBeenCalledTimes(2);
    expect(result.current.problem).toBe("terminal.openFailedFor: db, cache (terminal.limitRefused)");
  });

  it("hands back the requests from the one a run target refused on, without asking it for the rest", async () => {
    const locked = new ApiError("remote_engine_vault_locked", 423, { code: "remote_engine_vault_locked", message: "locked" });
    const openTerminalSession = vi.fn().mockResolvedValueOnce(opened("web")).mockRejectedValueOnce(locked);
    const client = api({ openTerminalSession });
    const { result } = renderHook(() => useTerminalSessions(client, namingTranslate));
    await waitFor(() => expect(result.current.loaded).toBe(true));

    await act(async () => {
      const refused = await result.current.openEach(
        [{ kind: "ssh", alias: "web" }, { kind: "ssh", alias: "db" }, { kind: "ssh", alias: "cache" }],
        () => undefined,
      );
      expect(refused).toEqual([{ kind: "ssh", alias: "db" }, { kind: "ssh", alias: "cache" }]);
    });

    expect(openTerminalSession).toHaveBeenCalledTimes(2);
    expect(result.current.remoteRefusal).toBe(locked);
    expect(result.current.problem).toBe("");
  });
});

describe("sessionSlotsLeft", () => {
  const live = { id: "a" } as TerminalSession;
  const ended = { id: "b", exited: { code: 0, at: "" } } as unknown as TerminalSession;

  it("counts the sessions that have not ended against the engine's limit", () => {
    expect(sessionSlotsLeft({ sessions: [live, ended], maxSessions: 3 })).toBe(2);
    expect(sessionSlotsLeft({ sessions: [live, live], maxSessions: 1 })).toBe(0);
  });

  it("knows no limit before the engine has said one", () => {
    expect(sessionSlotsLeft({ sessions: [live], maxSessions: 0 })).toBeNull();
  });
});

describe("terminalProblemKey", () => {
  it("tells a host key the person declined from one a non-interactive connection could not ask about", () => {
    expect(terminalProblemKey("host_key_declined")).toBe("terminal.hostKeyDeclined");
    expect(terminalProblemKey("host_key_unknown")).toBe("terminal.hostKeyUnknown");
  });

  it("says the VPN route is why reconnecting stopped, not that the terminal failed to open", () => {
    expect(terminalProblemKey("vpn_route_refused")).toBe("terminal.vpnRouteRefused");
  });

  it("says that the VPN route was disconnected when that cancelled the connection", () => {
    expect(terminalProblemKey("vpn_route_disconnected")).toBe("terminal.vpnRouteDisconnected");
  });

  it("says a connection that never connected failed, not that it is reconnecting", () => {
    expect(terminalProblemKey("connect_failed")).toBe("terminal.connectFailed");
    expect(terminalProblemKey("connect_refused")).toBe("terminal.connectRefused");
    expect(terminalProblemKey("connect_timed_out")).toBe("terminal.connectTimedOut");
    expect(terminalProblemKey("connect_host_not_found")).toBe("terminal.connectHostNotFound");
    expect(terminalProblemKey("connect_no_network")).toBe("terminal.connectNoNetwork");
    expect(terminalProblemKey("connect_host_unreachable")).toBe("terminal.connectHostUnreachable");
    expect(terminalProblemKey("connect_closed")).toBe("terminal.connectClosed");
    expect(terminalProblemKey("connect_closed_before_greeting")).toBe("terminal.connectClosedBeforeGreeting");
    expect(terminalProblemKey("connect_forwarding_prohibited")).toBe("terminal.connectForwardingProhibited");
  });

  it("says the server rejected authentication, not that the terminal failed to open", () => {
    expect(terminalProblemKey("authentication_rejected")).toBe("terminal.authenticationRejected");
  });

  it("says the route settings conflict when the VPN, ProxyJump and ProxyCommand cannot be combined", () => {
    expect(terminalProblemKey("route_misconfigured")).toBe("terminal.routeMisconfigured");
  });

  it("says the folder cannot be opened in a terminal when its name has control characters", () => {
    expect(terminalProblemKey("remote_working_directory_unsupported")).toBe(
      "terminal.remoteWorkingDirectoryUnsupported",
    );
  });

  it("says the engine folder cannot be used when the local shell cannot start there", () => {
    expect(terminalProblemKey("local_working_directory_unavailable")).toBe("terminal.localWorkingDirectoryUnavailable");
  });

  it("says that a symlinked known_hosts could not save the host key, not that the terminal failed to open", () => {
    expect(terminalProblemKey("known_hosts_symlink")).toBe("terminal.knownHostsSymlink");
  });
});

describe("a session's stream reporting its exit", () => {
  it("shows the status the stream reported at once, not 0 until the next listing", async () => {
    const running: TerminalSession = {
      id: "a", kind: "ssh", alias: "bastion", workspaceId: "default", title: "bastion", startedAt: "2026-10-28T09:00:00Z", state: "connected", problem: "",
    };
    const client = api({ terminalSessions: vi.fn().mockResolvedValue({ sessions: [running], maxSessions: 50 }) });
    const { result } = renderHook(() => useTerminalSessions(client, translate));
    await waitFor(() => expect(result.current.sessions).toHaveLength(1));

    act(() => result.current.markExited("a", { code: -1, signal: "", connectionLost: true }));

    expect(result.current.sessions[0]).toMatchObject({ state: "exited", exited: { code: -1, signal: "", connectionLost: true } });
  });
});

describe("a session's stream showing its program progress change", () => {
  const running: TerminalSession = {
    id: "a", kind: "shell", workspaceId: "default", title: "zsh", startedAt: "2026-11-06T09:00:00Z", state: "connected", problem: "",
  };
  const reporting: TerminalSession = { ...running, programProgress: { state: "normal", percent: 40 } };

  it("reads the list again at once, so the row changes with the pane header rather than on the next poll", async () => {
    const terminalSessions = vi.fn().mockResolvedValue({ sessions: [running], maxSessions: 50 });
    const client = api({ terminalSessions });
    const { result } = renderHook(() => useTerminalSessions(client, translate));
    await waitFor(() => expect(result.current.sessions).toHaveLength(1));
    terminalSessions.mockResolvedValue({ sessions: [reporting], maxSessions: 50 });

    act(() => result.current.programStateChanged());

    // waitFor gives up after a second, before the two-second poll would have read it.
    await waitFor(() => expect(result.current.sessions[0]?.programProgress).toEqual({ state: "normal", percent: 40 }));
  });

  it("reads one list at a time, and once more for the changes shown while a read was out", async () => {
    const answers: Array<(listing: { sessions: TerminalSession[]; maxSessions: number }) => void> = [];
    const terminalSessions = vi.fn()
      .mockResolvedValueOnce({ sessions: [running], maxSessions: 50 })
      .mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    const client = api({ terminalSessions });
    const { result } = renderHook(() => useTerminalSessions(client, translate));
    await waitFor(() => expect(result.current.sessions).toHaveLength(1));

    act(() => {
      result.current.programStateChanged();
      result.current.programStateChanged();
      result.current.programStateChanged();
    });
    expect(terminalSessions).toHaveBeenCalledTimes(2);

    await act(async () => answers[0]!({ sessions: [running], maxSessions: 50 }));
    await waitFor(() => expect(terminalSessions).toHaveBeenCalledTimes(3));
    await act(async () => answers[1]!({ sessions: [reporting], maxSessions: 50 }));

    expect(result.current.sessions[0]?.programProgress).toEqual({ state: "normal", percent: 40 });
    expect(terminalSessions).toHaveBeenCalledTimes(3);
  });
});

describe("エンジンの切り替え", () => {
  it("答えないリモートへ切り替えて戻ると、一覧を読み直すまで読み込み中のままになる", async () => {
    const listed = { sessions: [{ id: "a", state: "connected" }], maxSessions: 50 } as never;
    const neverAnswers = () => new Promise<never>(() => undefined);
    const r100 = api({ terminalSessions: vi.fn().mockResolvedValueOnce(listed).mockImplementation(neverAnswers) });
    const mirage = api({ terminalSessions: vi.fn(neverAnswers) });
    const { result, rerender } = renderHook(({ engine }) => useTerminalSessions(engine, translate), { initialProps: { engine: r100 } });
    await waitFor(() => expect(result.current.sessions).toHaveLength(1));

    rerender({ engine: mirage });
    rerender({ engine: r100 });
    // 読み終えていて0件だと、分割表示は閉じたセッションとして片付け、画面は Home へ移る（useHomeWithoutSessions）。
    expect(result.current.sessions).toHaveLength(0);
    expect(result.current.loaded).toBe(false);
  });
});
