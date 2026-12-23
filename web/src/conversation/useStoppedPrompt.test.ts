import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { KeyBarKey } from "../keybar/keySequences";
import type { SentPrompt } from "./returnedPrompt";
import type { ScreenCell } from "./terminalScreen";
import { useStoppedPrompt } from "./useStoppedPrompt";

const cells = (text: string): ScreenCell[] => [...text].map((character) => ({ text: character, dim: false, inverse: false }));

// claudeCodeStandIn は、Esc で returns を入力欄に戻し、Ctrl+U で終わりの行を消す、Claude Code の代わりである。
function claudeCodeStandIn({ input = "", returns }: { input?: string; returns: string | null }) {
  let rows = input.split("\n");
  const sent: string[] = [];
  const type = (key: string) => {
    sent.push(key);
    if (key === "Escape" && returns !== null) rows = returns.split("\n");
    if (key === "\x15") rows = rows.at(-1) === "" && rows.length > 1 ? rows.slice(0, -1) : [...rows.slice(0, -1), ""];
  };
  return {
    sent,
    input: () => rows.join("\n"),
    screen: {
      // 描き直しは、キーを送ったあとに来る。
      redrawn: async (_limitMs: number, until: () => boolean) => {
        await Promise.resolve();
        return until();
      },
      shownCells: () => [cells("─".repeat(20)), cells(`❯ ${rows[0]}`), ...rows.slice(1).map((row) => cells(`  ${row}`)), cells("─".repeat(20))],
    },
    sendInput: type,
    sendKey: ({ key }: KeyBarKey) => type(key ?? ""),
  };
}

function renderStop(claudeCode: ReturnType<typeof claudeCodeStandIn>, { empty = true }: { empty?: boolean } = {}) {
  const restore = vi.fn<(prompt: SentPrompt) => void>();
  const { result } = renderHook(() => useStoppedPrompt({ ...claudeCode, field: { empty, restore } }));
  return { stopped: () => result.current, restore };
}

const request: SentPrompt = { text: "並び順を直して。\n\nテストも足して。", images: [] };

describe("useStoppedPrompt", () => {
  it("返事の前に止めて文が戻ったら、チャットの入力欄へ移し、Claude Code の入力欄を空にする", async () => {
    const claudeCode = claudeCodeStandIn({ returns: request.text });
    const { stopped, restore } = renderStop(claudeCode);
    stopped().remember(request);
    await act(() => stopped().stop(null));
    expect(restore).toHaveBeenCalledExactlyOnceWith(request);
    expect(claudeCode.input()).toBe("");
  });

  it("ターミナルで打って送った文も、会話の記録と合えば移す", async () => {
    const claudeCode = claudeCodeStandIn({ returns: "並び順を直して" });
    const { stopped, restore } = renderStop(claudeCode);
    await act(() => stopped().stop({ text: "並び順を直して", images: [] }));
    expect(restore).toHaveBeenCalledExactlyOnceWith({ text: "並び順を直して", images: [] });
    expect(claudeCode.input()).toBe("");
  });

  it("チャットの入力欄に書きかけの文があれば、上書きせず、戻った文も消さない", async () => {
    const claudeCode = claudeCodeStandIn({ returns: request.text });
    const { stopped, restore } = renderStop(claudeCode, { empty: false });
    stopped().remember(request);
    await act(() => stopped().stop(null));
    expect(restore).not.toHaveBeenCalled();
    expect(claudeCode.input()).toBe(request.text);
  });

  it("返事を始めたあとに止めて文が戻らなければ、Esc だけを送る", async () => {
    const claudeCode = claudeCodeStandIn({ returns: null });
    const { stopped, restore } = renderStop(claudeCode);
    stopped().remember(request);
    await act(() => stopped().stop(null));
    expect(claudeCode.sent).toEqual(["Escape"]);
    expect(restore).not.toHaveBeenCalled();
  });

  it("止める前からターミナルで打ちかけていた文は、移さない", async () => {
    const claudeCode = claudeCodeStandIn({ input: "half typed", returns: null });
    const { stopped, restore } = renderStop(claudeCode);
    stopped().remember({ text: "half typed", images: [] });
    await act(() => stopped().stop(null));
    expect(restore).not.toHaveBeenCalled();
    expect(claudeCode.input()).toBe("half typed");
  });
});
