import { describe, expect, it } from "vitest";
import { placeShowingMatch, type SearchScreen } from "./searchBarPlace";

const barRows = 7;

// phone は、40行の画面で、帯が置いた端の7行を隠すスマホである。スクロールバックは300行ある。
function phone(firstLine: number, lastLine = firstLine): SearchScreen {
  return {
    match: { firstLine, lastLine },
    rows: 40,
    lastTopLine: 300,
    hiddenRows: { top: barRows, bottom: barRows },
  };
}

describe("placeShowingMatch", () => {
  it("帯より下に見えている一致では、画面も帯も動かさない", () => {
    expect(placeShowingMatch(phone(107), ["top", "bottom"], 100)).toEqual({ edge: "top", topLine: 100 });
    expect(placeShowingMatch(phone(139), ["top", "bottom"], 100)).toEqual({ edge: "top", topLine: 100 });
  });

  it("帯に隠れた一致は、帯のすぐ下に出るまでスクロールする", () => {
    expect(placeShowingMatch(phone(106), ["top", "bottom"], 100)).toEqual({ edge: "top", topLine: 99 });
    expect(placeShowingMatch(phone(100), ["top", "bottom"], 100)).toEqual({ edge: "top", topLine: 93 });
  });

  it("折り返して続く一致は、最初の行から見えるようにスクロールする", () => {
    expect(placeShowingMatch(phone(105, 108), ["top", "bottom"], 100)).toEqual({ edge: "top", topLine: 98 });
  });

  it("スクロールバックの先頭で、それより上へ動かせなければ、帯を下の端へ移す", () => {
    expect(placeShowingMatch(phone(3), ["top", "bottom"], 0)).toEqual({ edge: "bottom", topLine: 0 });
  });

  it("下の端に移した帯は、下へスクロールすれば一致が見えるあいだ、下に置いたままにする", () => {
    expect(placeShowingMatch(phone(20), ["bottom", "top"], 0)).toEqual({ edge: "bottom", topLine: 0 });
    expect(placeShowingMatch(phone(36), ["bottom", "top"], 0)).toEqual({ edge: "bottom", topLine: 4 });
  });

  it("スクロールバックの終わりで、それより下へ動かせなければ、帯を上の端へ戻す", () => {
    expect(placeShowingMatch(phone(339), ["bottom", "top"], 300)).toEqual({ edge: "top", topLine: 300 });
  });

  it("画面に収まらない長い一致は、最初の行を見せる", () => {
    expect(placeShowingMatch(phone(100, 180), ["top", "bottom"], 100)).toEqual({ edge: "top", topLine: 93 });
  });

  it("どの端に置いても見えなければ、画面も帯も動かさない", () => {
    expect(placeShowingMatch(phone(3), ["top"], 0)).toEqual({ edge: "top", topLine: 0 });
  });
});
