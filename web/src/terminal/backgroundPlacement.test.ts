import { describe, expect, it } from "vitest";
import { backgroundPlacementStyle, positionMatters } from "./backgroundPlacement";

describe("背景画像の置き方", () => {
  it("既定は、中央に寄せて隙間なく覆い、並べない", () => {
    expect(backgroundPlacementStyle({ backgroundFit: "cover", backgroundPosition: "center" })).toEqual({
      "--ui-term-image-size": "cover",
      "--ui-term-image-position": "center",
      "--ui-term-image-repeat": "no-repeat",
    });
  });

  it("並べるときは元の大きさで繰り返し、寄せた角から並べ始める", () => {
    expect(backgroundPlacementStyle({ backgroundFit: "tile", backgroundPosition: "top-left" })).toEqual({
      "--ui-term-image-size": "auto",
      "--ui-term-image-position": "left top",
      "--ui-term-image-repeat": "repeat",
    });
  });

  it("縦横を合わせて伸ばすときだけ、寄せる位置は見た目を変えない", () => {
    expect(positionMatters("stretch")).toBe(false);
    expect(positionMatters("contain")).toBe(true);
    expect(positionMatters("cover")).toBe(true);
  });
});
