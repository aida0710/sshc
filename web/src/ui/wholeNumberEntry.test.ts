import { describe, expect, it } from "vitest";
import { wholeNumberOf } from "./wholeNumberEntry";

describe("wholeNumberOf", () => {
  it.each([
    { typed: "120", value: 120 },
    { typed: " 007 ", value: 7 },
    { typed: "１２０", value: 120 },
  ])("「$typed」を $value と読む", ({ typed, value }) => {
    expect(wholeNumberOf(typed)).toBe(value);
  });

  it.each(["", "120-", "1024e", "1e2", "0x10", "14.5", "-5", "99999999999999999999"])("「%s」は整数と読まない", (typed) => {
    expect(wholeNumberOf(typed)).toBeNaN();
  });
});
