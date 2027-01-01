import { describe, expect, it } from "vitest";
import { monospaceTextEms } from "./monospaceTextWidth";

describe("monospaceTextEms", () => {
  it("半角の字は、字の大きさの0.6倍ずつに数える", () => {
    expect(monospaceTextEms("git pull")).toBeCloseTo(4.8);
  });

  it("全角の字は、字の大きさと同じ幅に数える", () => {
    expect(monospaceTextEms("ログを見る")).toBeCloseTo(5);
  });

  it("絵文字は、全角の字より広く数える", () => {
    expect(monospaceTextEms("🚀")).toBeGreaterThan(monospaceTextEms("全"));
  });
});
