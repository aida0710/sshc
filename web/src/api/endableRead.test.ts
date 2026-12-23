import { describe, expect, it } from "vitest";
import { createEndableRead } from "./endableRead";

// createHeldReads は、答えが来ないままの読み取りを始め、それぞれに渡された signal を控える。
function createHeldReads() {
  const signals: AbortSignal[] = [];
  const read = createEndableRead((signal) => {
    signals.push(signal);
    return new Promise<void>((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason as Error));
    });
  });
  return { read, signals };
}

describe("createEndableRead", () => {
  it("前の答えを待っているあいだは、次の読み取りを始めない", () => {
    const { read, signals } = createHeldReads();
    void read.start();
    void read.start();
    expect(signals).toHaveLength(1);
    expect(signals[0]!.aborted).toBe(false);
  });

  it("答えを待っている読み取りを終わらせると、次の読み取りがすぐ始まる", async () => {
    const { read, signals } = createHeldReads();
    const first = read.start();
    read.end();
    void read.start();
    await expect(first).rejects.toBeDefined();
    expect(signals.map((signal) => signal.aborted)).toEqual([true, false]);
    // 終わらせた読み取りの後始末は、次の読み取りの印を消さない。
    void read.start();
    expect(signals).toHaveLength(2);
  });
});
