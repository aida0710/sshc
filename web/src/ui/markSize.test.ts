import { describe, expect, it } from "vitest";
import { applicationSourceLines, mayHoldClassNames } from "../testing/applicationSources";

// 行の高さは偶数なので、アイコンや点の大きさが奇数や小数だと、上下の余りが半端になる。1倍の画面ではブラウザが印だけを
// 下へ丸めて描き、横の字とずれて見える。Tailwind の段階（size-3.5、size-4 など）はどれも偶数の px である。
const sizeInPixels = /(?<![\w-])size-\[([\d.]+)px\]/g;

function sizesThatMissTheMiddle(line: string): string[] {
  if (!mayHoldClassNames(line)) return [];
  return [...line.matchAll(sizeInPixels)].filter((found) => Number(found[1]) % 2 !== 0).map((found) => found[0]);
}

describe("looking for a mark that cannot stand at the middle of its line", () => {
  it("reports an odd size and a size with a fraction", () => {
    expect(sizesThatMissTheMiddle('<Icon name="plus" className="size-[15px]" />')).toEqual(["size-[15px]"]);
    expect(sizesThatMissTheMiddle('<span className="md:size-[7.5px]" />')).toEqual(["size-[7.5px]"]);
  });

  it("accepts an even size and a step of Tailwind's", () => {
    expect(sizesThatMissTheMiddle('<Icon name="plus" className="size-[18px] size-3.5 size-4" />')).toEqual([]);
  });
});

describe("marks beside text", () => {
  it("have an even size everywhere in the application", () => {
    const offenders = applicationSourceLines().flatMap(({ where, text }) => sizesThatMissTheMiddle(text).map((found) => `${where} ${found}`));

    expect(offenders).toEqual([]);
  });
});
