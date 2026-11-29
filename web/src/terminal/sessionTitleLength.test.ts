import { describe, expect, it } from "vitest";
import { maxSessionTitleLength, withinSessionTitleLength } from "./sessionTitleLength";

describe("withinSessionTitleLength", () => {
  it("leaves a name the engine takes as it is", () => {
    expect(withinSessionTitleLength("prod bastion")).toBe("prod bastion");
    expect(withinSessionTitleLength("😀".repeat(maxSessionTitleLength))).toBe("😀".repeat(maxSessionTitleLength));
  });

  it("cuts a longer name at the limit, counting characters rather than UTF-16 units", () => {
    expect(withinSessionTitleLength("日".repeat(70))).toBe("日".repeat(maxSessionTitleLength));
    expect(withinSessionTitleLength("😀".repeat(70))).toBe("😀".repeat(maxSessionTitleLength));
  });
});
