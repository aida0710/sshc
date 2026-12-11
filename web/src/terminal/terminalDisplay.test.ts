import { describe, expect, it } from "vitest";
import { displayOptions, standardTerminalDisplay, storedDisplay, terminalDisplayOf } from "./terminalDisplay";

describe("画面全体のターミナルの表示", () => {
  it("何も選んでいなければ、スクロールバーを出し、なめらかにスクロールせず、ペインを薄くしない", () => {
    expect(terminalDisplayOf({})).toEqual(standardTerminalDisplay);
    expect(displayOptions(standardTerminalDisplay, false)).toMatchObject({ smoothScrollDuration: 0, scrollbar: { width: 14 } });
  });

  it("スクロールバーを隠すと、xterm.js にスクロールバーを出させない", () => {
    expect(displayOptions({ ...standardTerminalDisplay, scrollbar: false }, false).scrollbar).toEqual({ showScrollbar: false });
  });

  it("なめらかなスクロールを選んでいても、OS が動きを減らす設定なら、すぐ動かす", () => {
    const smooth = { ...standardTerminalDisplay, smoothScroll: true };
    expect(displayOptions(smooth, false).smoothScrollDuration).toBeGreaterThan(0);
    expect(displayOptions(smooth, true).smoothScrollDuration).toBe(0);
  });

  it("保存する形には既定と違う項目だけを入れ、読み直すと同じになる", () => {
    expect(storedDisplay(standardTerminalDisplay)).toEqual({});
    const chosen = { scrollbar: false, smoothScroll: true, inactivePaneOpacity: 70 };
    expect(storedDisplay(chosen)).toEqual(chosen);
    expect(terminalDisplayOf(storedDisplay(chosen))).toEqual(chosen);
  });
});
