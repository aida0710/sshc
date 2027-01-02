import { describe, expect, it } from "vitest";
import { keyBarFit } from "./keyBarFit";

describe("keyBarFit", () => {
  it("収まるキーは、行の幅を等しく分ける", () => {
    // 幅 412px のスマホ（行は左右の余白を除いて 392px）に、既定の9個と「…」。
    expect(keyBarFit({ rowWidth: 392, columnCount: 10, minimumKeyWidth: 34 })).toEqual({ keyWidth: 39.2, scrolls: false });
  });

  it("幅 360px のスマホでも、既定の9個と「…」は下限以上の幅で収まる", () => {
    const fit = keyBarFit({ rowWidth: 340, columnCount: 10, minimumKeyWidth: 34 });

    expect(fit.scrolls).toBe(false);
    expect(fit.keyWidth).toBeGreaterThanOrEqual(34);
  });

  it("収まらなければスクロールし、見える幅をキーの幅でちょうど割り切る", () => {
    // ジョイスティックと Shift を足した11個と「…」。
    const fit = keyBarFit({ rowWidth: 340, columnCount: 12, minimumKeyWidth: 34 });

    expect(fit.scrolls).toBe(true);
    expect(fit.keyWidth).toBeGreaterThanOrEqual(34);
    expect(340 / fit.keyWidth).toBeCloseTo(Math.round(340 / fit.keyWidth));
  });
});
