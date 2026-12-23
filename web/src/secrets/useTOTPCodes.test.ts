import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TOTPCodeSet } from "../api/credentials";
import { useTOTPCodes } from "./useTOTPCodes";

const hourMs = 3_600_000;

function codeSet(current: string, remainingSeconds: number): TOTPCodeSet {
  return { previous: "000000", current, next: "999999", periodSeconds: 30, remainingSeconds };
}

async function readCodes(totpCodes: () => Promise<TOTPCodeSet>) {
  const api = { totpCodes: vi.fn(totpCodes) };
  const hook = renderHook(() => useTOTPCodes("production-otp", api));
  await act(() => vi.advanceTimersByTimeAsync(0));
  return { ...hook, api };
}

// マシンがスリープしているあいだは、時刻だけが進み、タイマーは動かない。
function sleep(durationMs: number) {
  vi.setSystemTime(Date.now() + durationMs);
}

function returnToPage() {
  act(() => { document.dispatchEvent(new Event("visibilitychange")); });
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("useTOTPCodes", () => {
  it("スリープから戻ると、期限が切れたコードを出さずに取り直す", async () => {
    const answers = [codeSet("111111", 17), codeSet("222222", 25)];
    let deliver: () => void = () => undefined;
    const { result, api } = await readCodes(() => {
      const answer = answers.shift()!;
      if (answers.length > 0) return Promise.resolve(answer);
      return new Promise((resolve) => { deliver = () => resolve(answer); });
    });
    expect(result.current).toMatchObject({ state: "ready", codes: { current: "111111" }, remainingSeconds: 17 });

    sleep(hourMs);
    returnToPage();

    expect(result.current.state).toBe("loading");
    expect(api.totpCodes).toHaveBeenCalledTimes(2);
    await act(async () => { deliver(); });
    expect(result.current).toMatchObject({ state: "ready", codes: { current: "222222" }, remainingSeconds: 25 });
  });

  it("画面に戻る知らせが無くても、時計が進んでいれば次の1秒で取り直す", async () => {
    const answers = [codeSet("111111", 17), codeSet("222222", 25)];
    const { result } = await readCodes(() => Promise.resolve(answers.shift()!));

    sleep(hourMs);
    await act(() => vi.advanceTimersByTimeAsync(1_000));

    expect(result.current).toMatchObject({ state: "ready", codes: { current: "222222" } });
  });

  it("期限が来ると取り直し、応答が届くまで表示を変えない", async () => {
    const answers = [codeSet("111111", 3), codeSet("222222", 30)];
    let deliver: () => void = () => undefined;
    const { result, api } = await readCodes(() => {
      const answer = answers.shift()!;
      if (answers.length > 0) return Promise.resolve(answer);
      return new Promise((resolve) => { deliver = () => resolve(answer); });
    });

    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(result.current).toMatchObject({ codes: { current: "111111" }, remainingSeconds: 1 });
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(result.current).toMatchObject({ state: "ready", codes: { current: "111111" }, remainingSeconds: 0 });
    await act(async () => { deliver(); });

    expect(result.current).toMatchObject({ codes: { current: "222222" }, remainingSeconds: 30 });
    expect(api.totpCodes).toHaveBeenCalledTimes(2);
  });

  it("応答を待つあいだにスリープしたら、届いたコードも取り直す", async () => {
    let deliver: () => void = () => undefined;
    const answers = [codeSet("111111", 17), codeSet("222222", 25)];
    const { result } = await readCodes(() => {
      const answer = answers.shift()!;
      if (answers.length === 0) return Promise.resolve(answer);
      return new Promise((resolve) => { deliver = () => resolve(answer); });
    });

    sleep(hourMs);
    await act(async () => { deliver(); });
    expect(result.current.state).toBe("loading");
    await act(() => vi.advanceTimersByTimeAsync(1_000));

    expect(result.current).toMatchObject({ state: "ready", codes: { current: "222222" } });
  });

  it("取り直せなかったら、知らせて、画面に戻ったときにもう一度取る", async () => {
    const totpCodes = vi.fn()
      .mockResolvedValueOnce(codeSet("111111", 17))
      .mockRejectedValueOnce(new Error("network_request_failed"))
      .mockResolvedValue(codeSet("222222", 25));
    const { result } = await readCodes(totpCodes);

    sleep(hourMs);
    returnToPage();
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(result.current.state).toBe("failed");
    // 失敗したままのあいだは、画面に戻るか［再試行］を押すまで取り直さない。
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(totpCodes).toHaveBeenCalledTimes(2);

    returnToPage();
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(result.current).toMatchObject({ state: "ready", codes: { current: "222222" } });
  });
});
