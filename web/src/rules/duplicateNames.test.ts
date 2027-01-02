import { describe, expect, it } from "vitest";
import { isNameTaken, unusedNameFrom } from "./duplicateNames";

describe("isNameTaken", () => {
  // internal/terminalworkspace の names_test.go も、同じ例を同じ名前と見なす。
  it.each(["Ops", "ops", "  OPS  ", "メイン"])("前後の空白と、大文字と小文字だけが違う名前は、同じ名前と見なす（%s）", (name) => {
    expect(isNameTaken(name, ["Ops", "メイン"])).toBe(true);
  });

  it("ほかの字が違えば、別の名前と見なす", () => {
    expect(isNameTaken("Ops 2", ["Ops"])).toBe(false);
  });

  it("空の名前どうしは、重複に数えない", () => {
    expect(isNameTaken(" ", [""])).toBe(false);
  });
});

describe("unusedNameFrom", () => {
  const maxCharacters = 12;

  it("同じ名前が無ければ、そのままの名前を返す", () => {
    expect(unusedNameFrom("Dracula", { takenNames: ["Nord"], maxCharacters })).toBe("Dracula");
  });

  it("同じ名前があれば、使われていない最初の番号を付ける", () => {
    expect(unusedNameFrom("Dracula", { takenNames: ["dracula"], maxCharacters })).toBe("Dracula 2");
    expect(unusedNameFrom("Dracula", { takenNames: ["Dracula", "Dracula 2", "Dracula 4"], maxCharacters })).toBe("Dracula 3");
  });

  it("番号を付けると上限を超える名前は、番号の前を縮める", () => {
    expect(unusedNameFrom("港の夜の配色をまとめた名前", { takenNames: ["港の夜の配色をまとめた名"], maxCharacters })).toBe("港の夜の配色をまとめ 2");
  });
});
