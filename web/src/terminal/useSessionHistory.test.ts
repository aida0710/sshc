import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { SessionPlace } from "./sessionHistory";
import { useSessionHistory } from "./useSessionHistory";
import type { SessionShowOutcome, ShowSessionOnRunTarget } from "./useShowSessionOnRunTarget";

type Props = { runTarget: string | null; sessionId: string | null; recording?: boolean; jumping?: boolean; gone?: readonly string[] };

// renderHistory は、画面の代わりに、見ているセッション（props）を書き換えて履歴を動かす。show は、戻る・進むが
// 開こうとしたセッションを calls に残し、answer で返す答えを決める。
function renderHistory(initialProps: Props, answer: (place: SessionPlace) => SessionShowOutcome | "later" | "refused" = () => "shown") {
  const calls: SessionPlace[] = [];
  const later: Array<(outcome: SessionShowOutcome) => void> = [];
  const show = vi.fn<ShowSessionOnRunTarget>((place, onOutcome) => {
    calls.push(place);
    const outcome = answer(place);
    if (outcome === "refused") return false;
    if (outcome === "later") later.push((value) => onOutcome?.(value));
    else onOutcome?.(outcome);
    return true;
  });
  const hook = renderHook((props: Props) => useSessionHistory({
    current: { runTarget: props.runTarget, sessionId: props.sessionId },
    recording: props.recording ?? true,
    jumping: props.jumping ?? false,
    isGone: (place) => (props.gone ?? []).includes(place.sessionId),
    show,
  }), { initialProps });
  return { ...hook, calls, later };
}

describe("useSessionHistory", () => {
  it("戻ると前に見ていたセッションを開き、着いたら進めるようになる", () => {
    const { result, rerender, calls } = renderHistory({ runTarget: null, sessionId: "r100" });
    rerender({ runTarget: null, sessionId: "mirage" });
    expect(result.current.canGoBack).toBe(true);
    expect(result.current.canGoForward).toBe(false);

    act(() => result.current.go("back"));
    rerender({ runTarget: null, sessionId: "r100" });

    expect(calls).toEqual([{ runTarget: null, sessionId: "r100" }]);
    expect(result.current.canGoBack).toBe(false);
    expect(result.current.canGoForward).toBe(true);
    expect(result.current.arrival).toEqual({ runTarget: null, sessionId: "r100", serial: 1 });

    act(() => result.current.go("forward"));
    rerender({ runTarget: null, sessionId: "mirage" });
    expect(calls.at(-1)).toEqual({ runTarget: null, sessionId: "mirage" });
    expect(result.current.arrival?.serial).toBe(2);
  });

  // エンジンを替えると、そのエンジンで前に開いていたセッションが一度出てから、戻る先が出る。途中を足すと、
  // 進む側の履歴が消えて、元のセッションへ進めなくなる。
  it("リモートセッションをまたいで戻るあいだに一度出るセッションは、履歴に足さない", () => {
    const { result, rerender } = renderHistory({ runTarget: "pelican", sessionId: "mirage" }, () => "later");
    rerender({ runTarget: null, sessionId: "r100" });

    act(() => result.current.go("back"));
    rerender({ runTarget: "pelican", sessionId: null, jumping: true });
    rerender({ runTarget: "pelican", sessionId: "dunlin", jumping: true });
    rerender({ runTarget: "pelican", sessionId: "mirage" });

    expect(result.current.canGoForward).toBe(true);
    expect(result.current.canGoBack).toBe(false);
    expect(result.current.arrival).toMatchObject({ runTarget: "pelican", sessionId: "mirage" });
  });

  it("閉じたと分かっているセッションは飛ばして、その前へ戻る", () => {
    const { result, rerender, calls } = renderHistory({ runTarget: null, sessionId: "r100" });
    rerender({ runTarget: null, sessionId: "mirage" });
    rerender({ runTarget: null, sessionId: "dunlin", gone: ["mirage"] });

    act(() => result.current.go("back"));

    expect(calls).toEqual([{ runTarget: null, sessionId: "r100" }]);
  });

  it("移ってから閉じていたと分かったときは、続けてその前へ戻る", () => {
    const { result, rerender, calls } = renderHistory(
      { runTarget: null, sessionId: "r100" },
      (place) => (place.sessionId === "mirage" ? "gone" : "shown"),
    );
    rerender({ runTarget: "pelican", sessionId: "mirage" });
    rerender({ runTarget: null, sessionId: "dunlin" });

    act(() => result.current.go("back"));

    expect(calls).toEqual([{ runTarget: "pelican", sessionId: "mirage" }, { runTarget: null, sessionId: "r100" }]);
    rerender({ runTarget: null, sessionId: "r100" });
    expect(result.current.canGoBack).toBe(false);
  });

  it("保存していない下書きを残してエンジンを替えなかったときは、履歴の位置を動かさない", () => {
    const { result, rerender } = renderHistory({ runTarget: "pelican", sessionId: "mirage" }, () => "refused");
    rerender({ runTarget: null, sessionId: "r100" });

    act(() => result.current.go("back"));

    expect(result.current.canGoBack).toBe(true);
    expect(result.current.canGoForward).toBe(false);
    rerender({ runTarget: null, sessionId: "dunlin" });
    expect(result.current.canGoBack).toBe(true);
  });

  it("ターミナルの画面を出していないあいだに選ばれたセッションは、履歴に足さない", () => {
    const { result, rerender } = renderHistory({ runTarget: null, sessionId: "r100" });
    rerender({ runTarget: null, sessionId: "mirage", recording: false });

    expect(result.current.canGoBack).toBe(false);
  });

  it("ほかのエンジンの一覧を待つあいだに続けて押しても、その先へ移る", () => {
    const { result, rerender, calls } = renderHistory({ runTarget: null, sessionId: "r100" }, () => "later");
    rerender({ runTarget: "pelican", sessionId: "mirage" });
    rerender({ runTarget: null, sessionId: "dunlin" });

    act(() => result.current.go("back"));
    rerender({ runTarget: "pelican", sessionId: null, jumping: true });
    act(() => result.current.go("back"));
    rerender({ runTarget: null, sessionId: "r100" });

    expect(calls).toEqual([{ runTarget: "pelican", sessionId: "mirage" }, { runTarget: null, sessionId: "r100" }]);
    expect(result.current.canGoBack).toBe(false);
    expect(result.current.arrival).toMatchObject({ runTarget: null, sessionId: "r100" });
  });
});
