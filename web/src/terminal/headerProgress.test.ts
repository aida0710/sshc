import { describe, expect, it } from "vitest";
import { headerProgress } from "./headerProgress";

describe("headerProgress", () => {
  it("プログラムが作業中だと知らせていれば、進み具合の報告が無くても、流れる光を出す", () => {
    expect(headerProgress({ reported: { state: "none" }, working: true, chatShown: false })).toEqual({ state: "indeterminate" });
  });

  it("チャットが見えていて作業中のあいだは、「作業中」の表示に任せて、何も出さない", () => {
    expect(headerProgress({ reported: { state: "none" }, working: true, chatShown: true })).toEqual({ state: "none" });
    expect(headerProgress({ reported: { state: "indeterminate" }, working: true, chatShown: true })).toEqual({ state: "none" });
  });

  it("どこまで進んだかの報告は、チャットが見えていても出す", () => {
    expect(headerProgress({ reported: { state: "normal", percent: 40 }, working: true, chatShown: true })).toEqual({ state: "normal", percent: 40 });
  });

  it("作業中の知らせを送らないプログラムの、どこまでか分からない進み具合も出す", () => {
    expect(headerProgress({ reported: { state: "indeterminate" }, working: false, chatShown: false })).toEqual({ state: "indeterminate" });
  });

  it("作業中でなく、報告も無ければ、何も出さない", () => {
    expect(headerProgress({ reported: { state: "none" }, working: false, chatShown: false })).toEqual({ state: "none" });
  });
});
