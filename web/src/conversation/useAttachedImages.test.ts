import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useAttachedImages } from "./useAttachedImages";

const picture = () => new Blob(["png"], { type: "image/png" });

// claudeCodeStandIn は、貼り付けた場所を覚え、read を呼ぶと、その画像を読んで印を出したことにする。
function claudeCodeStandIn() {
  const pasted: string[] = [];
  let shown = "❯ ";
  let settle: ((redrawn: boolean) => void) | null = null;
  let until: () => boolean = () => true;
  return {
    pasted,
    screen: {
      redrawn: (_limitMs: number, condition?: () => boolean) => new Promise<boolean>((resolve) => {
        settle = resolve;
        until = condition ?? (() => true);
      }),
      shownText: () => shown,
    },
    sendPaste: (text: string) => { pasted.push(text); },
    read: async () => {
      shown += `[Image #${pasted.length}] `;
      await act(async () => {
        if (until()) settle?.(true);
        await Promise.resolve();
      });
    },
    giveUp: async () => {
      await act(async () => {
        settle?.(false);
        await Promise.resolve();
      });
    },
  };
}

async function attachTwo(hook: { current: ReturnType<typeof useAttachedImages> }) {
  act(() => hook.current.add([picture(), picture()]));
  await waitFor(() => expect(hook.current.images).toHaveLength(2));
}

describe("useAttachedImages", () => {
  it("画像を1枚ずつ、Claude Codeが読んで印を出すのを待ってから次を渡す", async () => {
    const claudeCode = claudeCodeStandIn();
    const attach = vi.fn().mockResolvedValueOnce("/cache/first.png").mockResolvedValueOnce("/cache/second.png");
    const { result } = renderHook(() => useAttachedImages({ attach, screen: claudeCode.screen, sendPaste: claudeCode.sendPaste, onProblem: vi.fn() }));
    await attachTwo(result);

    let handedOver: Promise<boolean> | undefined;
    act(() => { handedOver = result.current.handOver(); });
    await waitFor(() => expect(claudeCode.pasted).toEqual(["/cache/first.png"]));
    expect(result.current.handingOver).toBe(true);
    await claudeCode.read();
    await waitFor(() => expect(claudeCode.pasted).toEqual(["/cache/first.png", "/cache/second.png"]));
    await claudeCode.read();
    await expect(handedOver).resolves.toBe(true);
    await waitFor(() => expect(result.current.images).toHaveLength(0));
    expect(result.current.handingOver).toBe(false);
  });

  it("途中で読まれなかったら知らせ、渡せた画像だけを外す", async () => {
    const claudeCode = claudeCodeStandIn();
    const onProblem = vi.fn();
    const attach = vi.fn().mockResolvedValue("/cache/picture.png");
    const { result } = renderHook(() => useAttachedImages({ attach, screen: claudeCode.screen, sendPaste: claudeCode.sendPaste, onProblem }));
    await attachTwo(result);

    let handedOver: Promise<boolean> | undefined;
    act(() => { handedOver = result.current.handOver(); });
    await waitFor(() => expect(claudeCode.pasted).toHaveLength(1));
    await claudeCode.read();
    await waitFor(() => expect(claudeCode.pasted).toHaveLength(2));
    await claudeCode.giveUp();
    await expect(handedOver).resolves.toBe(false);
    expect(onProblem).toHaveBeenCalledWith("not-sent");
    await waitFor(() => expect(result.current.images).toHaveLength(1));
  });

  it("大きすぎる画像は付けずに知らせる", () => {
    const onProblem = vi.fn();
    const { result } = renderHook(() => useAttachedImages({ attach: vi.fn(), screen: claudeCodeStandIn().screen, sendPaste: vi.fn(), onProblem }));
    const huge = new Blob(["png"]);
    Object.defineProperty(huge, "size", { value: (20 << 20) + 1 });
    act(() => result.current.add([huge]));
    expect(onProblem).toHaveBeenCalledWith("too-large");
    expect(result.current.images).toHaveLength(0);
  });
});
