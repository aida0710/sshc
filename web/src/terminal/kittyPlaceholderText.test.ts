import { describe, expect, it } from "vitest";
import { withoutKittyPlaceholders } from "./kittyPlaceholderText";

const placeholder = "\u{10eeee}\u0305\u030d";

describe("置き場所文字を除いた文字", () => {
  it("置き場所文字を空白にし、行の終わりには残さない", () => {
    expect(withoutKittyPlaceholders(`a ${placeholder}${placeholder} b\n${placeholder}${placeholder}\nc${placeholder} `)).toBe("a    b\n\nc");
  });

  it("置き場所文字の無い文字は、結合文字も行の終わりの空白も変えない", () => {
    const text = "e\u0301 \u0305 \nab  ";
    expect(withoutKittyPlaceholders(text)).toBe(text);
  });
});
