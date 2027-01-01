import { describe, expect, it } from "vitest";
import { beginsWithShownWords, hasSameWords } from "./screenWords";

describe("hasSameWords", () => {
  it.each([
    ["折り返しと飾りの記号だけが違う文", "Which color do you like?", "Which `color` do\nyou **like**?"],
    ["UTF-8 でないロケールの tmux が、日本語の字を _ と描いた文", "____ color ____________", "どの color にしますか？"],
  ])("%sは、同じ文と見分ける", (_difference, shown, original) => {
    expect(hasSameWords(shown, original)).toBe(true);
  });

  it.each([
    ["日本語の字", "どの大きさにしますか？", "どの色にしますか？"],
    ["_ と描かれずに残った字", "____ size ____________", "どの color にしますか？"],
  ])("%sが違えば、違う文と見分ける", (_difference, shown, original) => {
    expect(hasSameWords(shown, original)).toBe(false);
  });
});

describe("beginsWithShownWords", () => {
  it.each([
    ["折り返した文の1行目", "今の形の", "今の形のまま直す"],
    ["UTF-8 でないロケールの tmux が、日本語の字を _ と描いた1行目", "__A", "案A（今の形のまま直す）"],
  ])("%sから、元の文を見分ける", (_row, shown, original) => {
    expect(beginsWithShownWords(original, shown)).toBe(true);
  });

  it("1行目の字が違えば、違う文と見分ける", () => {
    expect(beginsWithShownWords("案A", "案B")).toBe(false);
    expect(beginsWithShownWords("案A", "__B")).toBe(false);
  });
});
