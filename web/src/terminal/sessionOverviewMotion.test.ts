import { describe, expect, it } from "vitest";
import { flightTransform, previewAspect, previewTextArea } from "./sessionOverviewMotion";

describe("flightTransform", () => {
  it("ターミナルの枠に置いた縮小画面を、タイルの位置と大きさへ重ねる", () => {
    const terminal = { left: 8, top: 54, width: 374, height: 480 };
    const tile = { left: 14, top: 120, width: 187, height: 240 };

    expect(flightTransform(terminal, tile)).toBe("translate(6px, 66px) scale(0.5, 0.5)");
  });

  it("枠の形が変わっていれば、縦と横を別の倍率にする", () => {
    expect(flightTransform({ left: 0, top: 0, width: 400, height: 300 }, { left: 0, top: 0, width: 200, height: 200 }))
      .toBe("translate(0px, 0px) scale(0.5, 0.6666666666666666)");
  });
});

describe("previewAspect", () => {
  it("タイルの縮小画面を、ターミナルの枠と同じ縦横の比にする", () => {
    expect(previewAspect({ left: 8, top: 54, width: 374, height: 440 })).toBeCloseTo(0.85);
  });

  it("枠が分からなければ、スマホの縦の画面に近い比にする", () => {
    expect(previewAspect(null)).toBe(0.75);
  });
});

describe("previewTextArea", () => {
  it("タイルの縮小画面に、出ていたターミナルの字の領域と同じ比で字を並べる", () => {
    const text = { left: 8 / 372, top: 8 / 440, width: 351 / 372, height: 416 / 440 };

    expect(previewTextArea({ left: 8, top: 54, width: 374, height: 442, text })).toEqual(text);
  });

  it("ターミナルが分からなければ、余白を置いた内側に並べる", () => {
    for (const area of [previewTextArea(null), previewTextArea({ left: 8, top: 54, width: 374, height: 442, text: null })]) {
      expect(area.left).toBeGreaterThan(0);
      expect(area.left + area.width).toBeLessThan(1);
    }
  });
});
