import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { usePendingResult } from "./usePendingResult";

describe("usePendingResult", () => {
  it("is pending while the result is awaited and hands the value back", async () => {
    const { result } = renderHook(() => usePendingResult());
    let finish = (_value: string) => {};
    const answer = new Promise<string>((resolve) => { finish = resolve; });

    let waited: Promise<string> = Promise.resolve("");
    act(() => { waited = result.current.wait(answer); });
    expect(result.current.pending).toBe(true);

    await act(async () => { finish("created"); await waited; });
    await expect(waited).resolves.toBe("created");
    expect(result.current.pending).toBe(false);
  });

  it("stops being pending when the result fails, and passes the failure on", async () => {
    const { result } = renderHook(() => usePendingResult());
    let waited: Promise<never> = Promise.reject(new Error("unused"));
    waited.catch(() => undefined);

    await act(async () => {
      waited = result.current.wait(Promise.reject(new Error("engine restarting")));
      await waited.catch(() => undefined);
    });
    await expect(waited).rejects.toThrow("engine restarting");
    expect(result.current.pending).toBe(false);
  });
});
