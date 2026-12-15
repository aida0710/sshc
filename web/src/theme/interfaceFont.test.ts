import { describe, expect, it } from "vitest";
import { interfaceFontOf, withInterfaceFont } from "./interfaceFont";

describe("画面のフォント", () => {
  it("選んだフォントをプリセットに入れ、ほかの外観の設定は残す", () => {
    const chosen = withInterfaceFont({ id: "one", appearance: { theme: "light" } }, "noto-sans-jp");
    expect(chosen.appearance).toEqual({ theme: "light", font: "noto-sans-jp" });
    expect(interfaceFontOf(chosen)).toBe("noto-sans-jp");
  });

  it("システムのフォントに戻すと、選んでいないプリセットと同じ形になる", () => {
    const back = withInterfaceFont({ id: "one", appearance: { theme: "light", font: "noto-sans-jp" } }, "");
    expect(back.appearance).toEqual({ theme: "light" });
  });

  it("名前の形をしていない値は、CSS に入れずシステムのフォントとして読む", () => {
    expect(interfaceFontOf({ id: "one", appearance: { font: 'x"; }' } })).toBe("");
  });
});
