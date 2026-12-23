import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { transferManagerFor } from "./transferManager";
import { useTransferQueuePolling } from "./useTransferQueuePolling";

// neverAnswers は、runTarget の転送の一覧に答えず、渡された signal を控える。
function neverAnswers(runTarget: string) {
  const signals: (AbortSignal | undefined)[] = [];
  vi.spyOn(transferManagerFor(runTarget), "reconcile").mockImplementation((signal) => {
    signals.push(signal);
    return new Promise((_resolve, reject) => {
      signal?.addEventListener("abort", () => reject(signal.reason as Error));
    });
  });
  return signals;
}

function poll(runTarget: string) {
  return renderHook(({ shown }: { shown: string }) => useTransferQueuePolling(shown, true), { initialProps: { shown: runTarget } });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(transferManagerFor("r100"), "reconcile").mockResolvedValue();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("useTransferQueuePolling", () => {
  it("転送の一覧に答えないエンジンを離れると、待つのをやめて、選んだエンジンの一覧を読む", async () => {
    const waiting = neverAnswers("mirage");
    const { rerender, unmount } = poll("mirage");
    expect(waiting).toHaveLength(1);

    rerender({ shown: "r100" });
    expect(waiting[0]!.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(transferManagerFor("r100").reconcile).toHaveBeenCalled();
    unmount();
  });

  it("裏で転送しているエンジンが答えなくても、画面に出しているエンジンの一覧を読み続ける", async () => {
    const waiting = neverAnswers("pelican");
    vi.spyOn(transferManagerFor("pelican"), "hasBrowserTransfers").mockReturnValue(true);
    const { rerender, unmount } = poll("pelican");
    rerender({ shown: "r100" });
    await vi.advanceTimersByTimeAsync(6_000);
    expect(waiting).toHaveLength(1);
    expect(waiting[0]!.aborted).toBe(false);
    expect(transferManagerFor("r100").reconcile).toHaveBeenCalledTimes(3);
    unmount();
  });

  it("一覧を読めるのを待っている転送があるエンジンは、離れても一覧を読むのをやめない", () => {
    const waiting = neverAnswers("dunlin");
    vi.spyOn(transferManagerFor("dunlin"), "waitsForListing").mockReturnValue(true);
    const { rerender, unmount } = poll("dunlin");
    rerender({ shown: "r100" });
    expect(waiting[0]!.aborted).toBe(false);
    unmount();
  });
});
