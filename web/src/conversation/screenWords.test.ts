import { describe, expect, it } from "vitest";
import { beginsWithOriginalWords, beginsWithShownWords, hasSameWords } from "./screenWords";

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

describe("beginsWithOriginalWords", () => {
  it.each([
    ["終わりを落とした文", "どの検査を、どのマシンで流しますか？", "どの検査を、どのマ…"],
    ["UTF-8 でないロケールの tmux が描いた文の、終わりを落とした文", "____ color ____________", "どの color に…"],
    ["tmux がどの字も _ と描いた文の、終わりを落とした文", "____________", "どの色に…"],
  ])("%sから、画面の文を見分ける", (_original, shown, original) => {
    expect(beginsWithOriginalWords(shown, original)).toBe(true);
  });

  it.each([
    ["始まりの字が違う文", "どの大きさにしますか？", "どの色に…"],
    ["落とした所より短い文", "どの検査を", "どの検査を、どのマ…"],
    ["日本語の文と比べる、英語の文", "Which sizes do you need?", "どの色に…"],
  ])("%sは、違う文と見分ける", (_difference, shown, original) => {
    expect(beginsWithOriginalWords(shown, original)).toBe(false);
  });
});
