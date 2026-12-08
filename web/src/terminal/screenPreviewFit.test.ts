import { describe, expect, it } from "vitest";
import { screenPreviewFit } from "./screenPreviewFit";

describe("screenPreviewFit", () => {
  it("ターミナルの大きさの枠では、ターミナルと同じ余白を置き、その内側に行を並べる", () => {
    // 幅 372px のターミナルに 8px の余白。写しを同じ大きさの枠に置くと、余白も 8px になる。
    const fit = screenPreviewFit({ frameWidth: 372, frameHeight: 480, screenWidth: 712, rows: 29, inset: 8 / 372 });

    expect(fit.paddingPx).toBeCloseTo(8);
    expect(fit.scale * 712).toBeCloseTo(372 - 16);
    expect(fit.lineHeightPx! * fit.scale * 29).toBeCloseTo(480 - 16);
  });

  it("縮めたタイルでは、余白も同じ比で縮める", () => {
    const fit = screenPreviewFit({ frameWidth: 186, frameHeight: 240, screenWidth: 712, rows: 29, inset: 8 / 372 });

    expect(fit.paddingPx).toBeCloseTo(4);
    expect(fit.scale * 712).toBeCloseTo(186 - 8);
  });

  it("余白が無ければ、枠いっぱいに並べる", () => {
    const fit = screenPreviewFit({ frameWidth: 200, frameHeight: 300, screenWidth: 400, rows: 10, inset: 0 });

    expect(fit).toEqual({ scale: 0.5, lineHeightPx: 60, paddingPx: 0 });
  });

  it("行が無ければ、行の高さを決めない", () => {
    expect(screenPreviewFit({ frameWidth: 200, frameHeight: 300, screenWidth: 400, rows: 0, inset: 0 }).lineHeightPx).toBeNull();
  });
});
