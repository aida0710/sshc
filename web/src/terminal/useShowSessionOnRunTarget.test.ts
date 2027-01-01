import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { TerminalSession } from "../api/terminalSessions";
import { useShowSessionOnRunTarget } from "./useShowSessionOnRunTarget";

function session(id: string): TerminalSession {
  return { id, kind: "shell", workspaceId: "default", title: id, startedAt: "2026-12-08T09:00:00Z", state: "connected", problem: "" };
}

type Props = { runTarget: string | null; sessions: TerminalSession[]; sessionsLoaded: boolean; sessionsRefused?: boolean };

type SelectRunTarget = (runTarget: string | null, whenSelected: () => void) => boolean;

const selectAtOnce: SelectRunTarget = (_runTarget, whenSelected) => {
  whenSelected();
  return true;
};

function renderShow(initialProps: Props, selectRunTarget: SelectRunTarget = selectAtOnce) {
  const showSession = vi.fn();
  const select = vi.fn(selectRunTarget);
  const hook = renderHook((props: Props) => useShowSessionOnRunTarget({ ...props, showSession, selectRunTarget: select }), { initialProps });
  return { ...hook, showSession, select };
}

describe("useShowSessionOnRunTarget", () => {
  it("選んでいるエンジンのセッションは、すぐ開く", () => {
    const { result, showSession, select } = renderShow({ runTarget: null, sessions: [session("r100")], sessionsLoaded: true });

    act(() => {
      result.current.show({ runTarget: null, sessionId: "r100" });
    });

    expect(showSession).toHaveBeenCalledWith("r100");
    expect(select).not.toHaveBeenCalled();
  });

  it("ほかのエンジンのセッションは、そのエンジンを選び、一覧を読み終えてから開く", () => {
    const { result, rerender, showSession, select } = renderShow({ runTarget: null, sessions: [session("r100")], sessionsLoaded: true });

    act(() => {
      result.current.show({ runTarget: "pelican", sessionId: "mirage" });
    });
    expect(select).toHaveBeenCalledWith("pelican", expect.any(Function));

    rerender({ runTarget: "pelican", sessions: [], sessionsLoaded: false });
    expect(showSession).not.toHaveBeenCalled();

    rerender({ runTarget: "pelican", sessions: [session("mirage")], sessionsLoaded: true });
    expect(showSession).toHaveBeenCalledWith("mirage");
  });

  it("読み終えた一覧にもう無いセッションは開かない", () => {
    const { result, rerender, showSession } = renderShow({ runTarget: null, sessions: [], sessionsLoaded: true });

    act(() => {
      result.current.show({ runTarget: "pelican", sessionId: "mirage" });
    });
    rerender({ runTarget: "pelican", sessions: [session("dunlin")], sessionsLoaded: true });

    expect(showSession).not.toHaveBeenCalled();
  });

  it("エンジンを替えなかったときは、あとで同じエンジンを選んでも開かない", () => {
    const { result, rerender, showSession } = renderShow({ runTarget: null, sessions: [], sessionsLoaded: true }, () => false);

    act(() => {
      result.current.show({ runTarget: "pelican", sessionId: "mirage" });
    });
    rerender({ runTarget: "pelican", sessions: [session("mirage")], sessionsLoaded: true });

    expect(showSession).not.toHaveBeenCalled();
  });

  it("下書きの破棄を確かめてからエンジンが替わったときも、選んだセッションを開く", () => {
    let discardDraft: () => void = () => undefined;
    const { result, rerender, showSession } = renderShow({ runTarget: null, sessions: [], sessionsLoaded: true }, (_runTarget, whenSelected) => {
      discardDraft = whenSelected;
      return false;
    });

    act(() => {
      expect(result.current.show({ runTarget: "pelican", sessionId: "mirage" })).toBe(false);
    });
    expect(result.current.jumping).toBeNull();

    act(() => discardDraft());
    rerender({ runTarget: "pelican", sessions: [session("mirage")], sessionsLoaded: true });

    expect(showSession).toHaveBeenCalledWith("mirage");
  });

  it("開いたか、閉じていたか、一覧を断られて確かめられなかったかを知らせる", () => {
    const outcomes: string[] = [];
    const { result, rerender } = renderShow({ runTarget: null, sessions: [session("r100")], sessionsLoaded: true });

    act(() => {
      result.current.show({ runTarget: null, sessionId: "r100" }, (outcome) => outcomes.push(outcome));
    });
    act(() => {
      result.current.show({ runTarget: "pelican", sessionId: "mirage" }, (outcome) => outcomes.push(outcome));
    });
    rerender({ runTarget: "pelican", sessions: [session("dunlin")], sessionsLoaded: true });
    act(() => {
      result.current.show({ runTarget: "dunlin", sessionId: "mirage" }, (outcome) => outcomes.push(outcome));
    });
    rerender({ runTarget: "dunlin", sessions: [], sessionsLoaded: true, sessionsRefused: true });

    expect(outcomes).toEqual(["shown", "gone", "unlisted"]);
  });

  it("エンジンを替えて待つあいだは、待っているセッションを jumping に出す", () => {
    const { result, rerender } = renderShow({ runTarget: null, sessions: [], sessionsLoaded: true });

    act(() => {
      result.current.show({ runTarget: "pelican", sessionId: "mirage" });
    });
    rerender({ runTarget: "pelican", sessions: [], sessionsLoaded: false });
    expect(result.current.jumping).toEqual({ runTarget: "pelican", sessionId: "mirage" });

    rerender({ runTarget: "pelican", sessions: [session("mirage")], sessionsLoaded: true });
    expect(result.current.jumping).toBeNull();
  });

  it("待つあいだにほかのエンジンを選び直したら、あとで同じエンジンへ戻っても開かない", () => {
    const { result, rerender, showSession } = renderShow({ runTarget: null, sessions: [], sessionsLoaded: true });

    act(() => {
      result.current.show({ runTarget: "pelican", sessionId: "mirage" });
    });
    rerender({ runTarget: "dunlin", sessions: [], sessionsLoaded: false });
    expect(result.current.jumping).toBeNull();
    rerender({ runTarget: "pelican", sessions: [session("mirage")], sessionsLoaded: true });

    expect(showSession).not.toHaveBeenCalled();
  });

  it("移った先のエンジンで一覧を待つあいだに元のエンジンへ戻ったら、待つのをやめる", () => {
    const { result, rerender, showSession } = renderShow({ runTarget: null, sessions: [], sessionsLoaded: true });

    act(() => {
      result.current.show({ runTarget: "pelican", sessionId: "mirage" });
    });
    rerender({ runTarget: "pelican", sessions: [], sessionsLoaded: false });
    rerender({ runTarget: null, sessions: [], sessionsLoaded: true });
    expect(result.current.jumping).toBeNull();

    rerender({ runTarget: "pelican", sessions: [session("mirage")], sessionsLoaded: true });
    expect(showSession).not.toHaveBeenCalled();
  });
});
