import { describe, expect, it } from "vitest";
import { workingMarkCorners, workingMarkFrameCount, workingMarkPath } from "./workingMarkShape";

describe("作業中の印の形", () => {
  it("丸、角の丸い四角、葉の形、向きを変えた葉の形の順に変わり、丸に戻る", () => {
    const cornersAt = (at: number) => workingMarkCorners(at).map((corner) => corner.toFixed(2));
    expect(cornersAt(0)).toEqual(["0.50", "0.50"]);
    expect(cornersAt(0.22)).toEqual(["0.30", "0.30"]);
    expect(cornersAt(0.5)).toEqual(["0.50", "0.16"]);
    expect(cornersAt(0.78)).toEqual(["0.16", "0.50"]);
    expect(cornersAt(1)).toEqual(["0.50", "0.50"]);
  });

  it("四角から葉の形へは、角が行き来せずに変わる", () => {
    const between = Array.from({ length: 15 }, (_, step) => workingMarkCorners(0.22 + step * 0.02));
    for (const [index, [rounding, pointing]] of between.slice(1).entries()) {
      expect(rounding).toBeGreaterThan(between[index]![0]);
      expect(pointing).toBeLessThan(between[index]![1]);
    }
  });

  it("となりのコマへ移るときに輪郭が動く距離は、いちばん大きい印（20px）でも 0.25px に満たない", () => {
    // 角丸を1変えると、角の輪郭は対角の向きに √2 - 1 だけ動く。
    const outlineShift = (from: number, to: number) => Math.abs(to - from) * (Math.SQRT2 - 1) * 20;
    for (let frame = 0; frame < workingMarkFrameCount; frame += 1) {
      const current = workingMarkCorners(frame / workingMarkFrameCount);
      const next = workingMarkCorners((frame + 1) / workingMarkFrameCount);
      expect(outlineShift(current[0], next[0])).toBeLessThan(0.25);
      expect(outlineShift(current[1], next[1])).toBeLessThan(0.25);
    }
  });

  it("コマの数だけ、閉じた輪郭を並べる", () => {
    expect(workingMarkPath.match(/M[^MZ]*Z/g)).toHaveLength(workingMarkFrameCount);
  });
});
