import { describe, expect, it } from "vitest";
import { lightSprites, type LightSprite } from "./edgeLight";

// strongestOpacity は、粒の塗りのうち、いちばん濃い所の濃さ（%）である。
function strongestOpacity(sprite: LightSprite): number {
  return Math.max(...[...sprite.background.matchAll(/currentColor ([\d.]+)%/g)].map((found) => Number(found[1])));
}

// 細い線の粒（横に長い粒）だけを、光の後ろから前への順に取り出す。
function lineSprites(perimeter: number): LightSprite[] {
  return lightSprites(perimeter).filter((sprite) => sprite.width > sprite.height).sort((left, right) => left.distance - right.distance);
}

describe("lightSprites", () => {
  it("線の粒は、光の中心でいちばん濃く、前後の端へ向かって薄くなる", () => {
    const line = lineSprites(200);
    const center = line.find((sprite) => sprite.distance === 0);
    const tail = line.at(0);
    const head = line.at(-1);

    expect(center && strongestOpacity(center)).toBeCloseTo(94);
    expect(tail && strongestOpacity(tail)).toBeLessThan(30);
    expect(head && strongestOpacity(head)).toBeLessThan(30);
  });

  it("粒は、光の届く範囲（縁の半分強）にだけ並べる", () => {
    const perimeter = 200;
    const farthest = Math.max(...lineSprites(perimeter).map((sprite) => Math.abs(sprite.distance)));

    // 光は縁の 56% を占めるので、中心から前後へ 28% までに収まる。
    expect(farthest).toBeLessThan(0.28 * perimeter);
    expect(farthest).toBeGreaterThan(0.2 * perimeter);
  });

  it("縁が長いほど、粒の数が増える", () => {
    expect(lightSprites(400).length).toBeGreaterThan(lightSprites(200).length);
  });

  it("縁の長さが無いときは、粒を作らない", () => {
    expect(lightSprites(0)).toEqual([]);
  });
});
