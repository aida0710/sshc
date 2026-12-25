import { describe, expect, it } from "vitest";
import { jsxElements } from "../testing/jsxElements";

// 検索欄は SearchField で書く（2026-12-25、虫眼鏡の印の位置と大きさ、欄の高さがばらつき、5か所でスマホのキーボードの
// 自動の修正が止まっていなかったのをそろえた）。この検査は、type="search" の欄を手で書いたものを見つける。外すものは、
// 欄の前の行に search-field-exempt と理由を書く。
const exemption = "search-field-exempt";
const sharedPart = "src/ui/SearchField.tsx";

describe("fields that search", () => {
  it("are a SearchField", () => {
    const offenders = jsxElements("input")
      .filter((input) => /type="search"/.test(input.attributes) && !input.where.startsWith(sharedPart) && !input.previousLine.includes(exemption))
      .map((input) => input.where);

    expect(offenders, `use SearchField for these fields, or say why not:\n${offenders.join("\n")}`).toEqual([]);
  });
});
