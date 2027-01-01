import { describe, expect, it } from "vitest";
import { monospaceTextEms, wideCharacterCount } from "./monospaceTextWidth";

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

describe("wideCharacterCount", () => {
  it("全角の字と絵文字だけを数え、半角の字は数えない", () => {
    expect(wideCharacterCount("git pull")).toBe(0);
    expect(wideCharacterCount("logを見る🚀")).toBe(4);
  });
});
