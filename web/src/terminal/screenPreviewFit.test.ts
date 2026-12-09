import { describe, expect, it } from "vitest";
import { screenPreviewFit } from "./screenPreviewFit";

// 幅 372px・高さ 480px の枠に、8px の余白を置いたターミナル。字の領域は 45桁×7.8px と 29行×16px で、右に
// スクロールバーと余りの 13px、下に余りの 8px が残る。
const terminalArea = { left: 8 / 372, top: 8 / 480, width: 351 / 372, height: 464 / 480 };

describe("screenPreviewFit", () => {
  it("ターミナルの大きさの枠では、字をターミナルの字の領域と同じ所に同じ幅で並べる", () => {
    const fit = screenPreviewFit({ frameWidth: 372, frameHeight: 480, screenWidth: 712, rows: 29, area: terminalArea });

    expect(fit.leftPx).toBeCloseTo(8);
    expect(fit.topPx).toBeCloseTo(8);
    // 右端は字の領域の右端（8 + 351 = 359px）で止まり、枠の内側いっぱい（364px）までは広げない。
    expect(fit.leftPx + fit.scale * 712).toBeCloseTo(359);
    expect(fit.topPx + fit.lineHeightPx! * fit.scale * 29).toBeCloseTo(472);
  });

  it("縮めたタイルでは、余白と字の領域を同じ比で縮める", () => {
    const fit = screenPreviewFit({ frameWidth: 186, frameHeight: 240, screenWidth: 712, rows: 29, area: terminalArea });

    expect(fit.leftPx).toBeCloseTo(4);
    expect(fit.scale * 712).toBeCloseTo(351 / 2);
    expect(fit.lineHeightPx! * fit.scale * 29).toBeCloseTo(464 / 2);
  });

  it("字の領域が枠の中いっぱいなら、枠いっぱいに並べる", () => {
    const fit = screenPreviewFit({ frameWidth: 200, frameHeight: 300, screenWidth: 400, rows: 10, area: { left: 0, top: 0, width: 1, height: 1 } });

    expect(fit).toEqual({ scale: 0.5, lineHeightPx: 60, leftPx: 0, topPx: 0 });
  });

  it("行が無ければ、行の高さを決めない", () => {
    expect(screenPreviewFit({ frameWidth: 200, frameHeight: 300, screenWidth: 400, rows: 0, area: terminalArea }).lineHeightPx).toBeNull();
  });
});
