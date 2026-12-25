import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { OfflineCover } from "./offlineCover";
import { useHiddenOfflineNotice } from "./useHiddenOfflineNotice";

type ShownTerminal = { cover: OfflineCover | null; onScreen?: boolean };

function hideDuring(cover: OfflineCover) {
  const initialProps: ShownTerminal = { cover };
  const hook = renderHook((terminal: ShownTerminal) => useHiddenOfflineNotice(terminal.cover, terminal.onScreen ?? true), { initialProps });
  act(() => hook.result.current.hide());
  expect(hook.result.current.hidden).toBe(true);
  return hook;
}

describe("払って隠した、切れたターミナルの知らせ", () => {
  it("再試行の回数や秒が変わっても、隠したままにする", () => {
    const { result, rerender } = hideDuring({ kind: "link-waiting", attempt: 2, seconds: 4 });
    rerender({ cover: { kind: "link-connecting", attempt: 2 } });
    rerender({ cover: { kind: "link-waiting", attempt: 3, seconds: 8 } });
    expect(result.current.hidden).toBe(true);
  });

  it("別の場面へ移ると、また出す", () => {
    const { result, rerender } = hideDuring({ kind: "link-waiting", attempt: 2, seconds: 4 });
    rerender({ cover: { kind: "link-stopped" } });
    expect(result.current.hidden).toBe(false);
  });

  it("ほかの画面へ移って戻ると、同じ場面でもまた出す", () => {
    const cover: OfflineCover = { kind: "disconnected" };
    const { result, rerender } = hideDuring(cover);
    rerender({ cover, onScreen: false });
    rerender({ cover, onScreen: true });
    expect(result.current.hidden).toBe(false);
  });

  it("つなぎ直しがまた断られると、前と同じ理由でもまた出す", () => {
    const { result, rerender } = hideDuring({ kind: "not-connected" });
    rerender({ cover: { kind: "connecting" } });
    rerender({ cover: { kind: "not-connected" } });
    expect(result.current.hidden).toBe(false);
  });
});
