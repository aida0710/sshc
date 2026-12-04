import { describe, expect, it } from "vitest";
import { edgePathKeyframes, edgePerimeter } from "./edgePath";

describe("edgePerimeter", () => {
  it("ピルの形の1周は、上下の辺と、両端の半円を合わせた長さになる", () => {
    expect(edgePerimeter({ width: 80, height: 28, radius: 14 })).toBeCloseTo(2 * 52 + 2 * Math.PI * 14);
  });

  it("高さの半分より大きい角丸は、半円に収める", () => {
    expect(edgePerimeter({ width: 80, height: 28, radius: 40 })).toBeCloseTo(edgePerimeter({ width: 80, height: 28, radius: 14 }));
  });
});

describe("edgePathKeyframes", () => {
  it("上の辺の左端から始まり、時計回りに1周して同じ場所へ戻る", () => {
    const keyframes = edgePathKeyframes({ width: 100, height: 60, radius: 10 });

    expect(keyframes.at(0)).toEqual({ offset: 0, transform: "translate(10px, 10px) rotate(0deg) translate(0px, -10px)" });
    expect(keyframes.at(-1)).toEqual({ offset: 1, transform: "translate(10px, 10px) rotate(360deg) translate(0px, -10px)" });
  });

  it("辺では位置だけを、角では向きだけを変える", () => {
    const transforms = edgePathKeyframes({ width: 100, height: 60, radius: 10 }).map((keyframe) => keyframe.transform);

    // 上の辺を右へ進み、右上の角で向きを 90 度変える。
    expect(transforms.slice(0, 3)).toEqual([
      "translate(10px, 10px) rotate(0deg) translate(0px, -10px)",
      "translate(90px, 10px) rotate(0deg) translate(0px, -10px)",
      "translate(90px, 10px) rotate(90deg) translate(0px, -10px)",
    ]);
  });

  it("区切りの時刻は、辺と角の長さに比例する", () => {
    const box = { width: 100, height: 60, radius: 10 };
    const perimeter = edgePerimeter(box);
    const offsets = edgePathKeyframes(box).map((keyframe) => Number(keyframe.offset));

    // 上の辺は 80px、右上の角は半径 10px の4分の1の円。
    expect(offsets[1]).toBeCloseTo(80 / perimeter);
    expect(offsets[2]).toBeCloseTo((80 + (Math.PI * 10) / 2) / perimeter);
  });

  it("大きさの無い箱では、動きを作らない", () => {
    expect(edgePathKeyframes({ width: 0, height: 0, radius: 14 })).toEqual([]);
  });
});
