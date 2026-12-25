import { describe, expect, it } from "vitest";
import { applicationSourceLines } from "../testing/applicationSources";

// 画面の上に浮かべる小さな面の枠は floatingCard で書く（2026-12-25、ターミナルの3つの吹き出しで、角丸が8・10・12px、
// 地と影も違っていたのをそろえた）。この検査は、固定して置く要素に、枠と影を手で書いた行を見つける。丸い印
// （rounded-full）は面ではないので数えない。
const handWrittenCard = /\bfixed\b.*\brounded-(?:sm|md|lg|xl|inset)\b.*\bshadow-(?:float|overlay|card)\b/;

describe("cards floating over the screen", () => {
  it("use floatingCard", () => {
    const offenders = applicationSourceLines().filter((line) => handWrittenCard.test(line.text)).map((line) => line.where);

    expect(offenders, `use floatingCard for these cards:\n${offenders.join("\n")}`).toEqual([]);
  });
});
