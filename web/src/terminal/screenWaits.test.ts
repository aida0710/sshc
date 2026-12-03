import { describe, expect, it, vi } from "vitest";
import { shownScreenText, waitForOutput } from "./screenWaits";

function terminalStandIn(lines: string[] = []) {
  const listeners = new Set<() => void>();
  return {
    rows: 2,
    buffer: { active: { baseY: Math.max(lines.length - 2, 0), getLine: (row: number) => (lines[row] === undefined ? undefined : { translateToString: () => lines[row] }) } },
    onWriteParsed: (listener: () => void) => {
      listeners.add(listener);
      return { dispose: () => listeners.delete(listener) };
    },
    draw: () => listeners.forEach((listener) => listener()),
    listening: () => listeners.size,
  } as never as Parameters<typeof waitForOutput>[0] & { draw: () => void; listening: () => number };
}

describe("waitForOutput", () => {
  it("ターミナルが描き直すと、待ち終わる", async () => {
    const view = terminalStandIn();
    const waited = waitForOutput(view, 1000);
    view.draw();
    await expect(waited).resolves.toBe(true);
    expect(view.listening()).toBe(0);
  });

  it("条件があるときは、条件が満たされる描き直しまで待つ", async () => {
    const view = terminalStandIn();
    let shown = false;
    const waited = waitForOutput(view, 1000, () => shown);
    view.draw();
    shown = true;
    view.draw();
    await expect(waited).resolves.toBe(true);
  });

  it("上限までに描き直しが無ければ、待つのをやめる", async () => {
    vi.useFakeTimers();
    const view = terminalStandIn();
    const waited = waitForOutput(view, 1000);
    vi.advanceTimersByTime(1000);
    await expect(waited).resolves.toBe(false);
    expect(view.listening()).toBe(0);
    vi.useRealTimers();
  });
});

describe("shownScreenText", () => {
  it("さかのぼった行ではなく、いちばん下の1画面を返す", () => {
    expect(shownScreenText(terminalStandIn(["古い行", "❯ [Image #1]", "  auto mode on"]))).toBe("❯ [Image #1]\n  auto mode on");
  });
});
