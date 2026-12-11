import { describe, expect, it } from "vitest";
import { defaultStack, fontStack } from "../ui/monospaceFonts";
import { conversationLookVariables, standardConversationLook, type ConversationLook } from "./conversationLook";

const look = (chosen: Partial<ConversationLook>): ConversationLook => ({ ...standardConversationLook, ...chosen });

describe("チャットの見た目", () => {
  it("何も選ばないと、PC の返事は 13px で行は 22px、自分の発言の行は 20px になる", () => {
    expect(conversationLookVariables({ look: standardConversationLook, mobile: false, terminalFontStack: defaultStack })).toMatchObject({
      "--conversation-text-size": "13px",
      "--conversation-line-height": "22px",
      "--conversation-prompt-line-height": "20px",
      "--conversation-small-text-size": "12px",
      "--conversation-code-block-text-size": "12px",
      "--conversation-message-gap": "12px",
      "--conversation-paragraph-gap": "8px",
      "--conversation-list-item-gap": "4px",
      "--conversation-width": "768px",
      "--conversation-composer-text-size": "13px",
      "--conversation-composer-line-height": "24px",
      "--conversation-composer-padding": "10px",
    });
  });

  it("何も選ばないと、スマホの返事は 16px で行は 26px、文の中のコードは 14px、コードブロックは 12px、発言と段落の間は PC より広くなる", () => {
    expect(conversationLookVariables({ look: standardConversationLook, mobile: true, terminalFontStack: defaultStack })).toMatchObject({
      "--conversation-text-size": "16px",
      "--conversation-line-height": "26px",
      "--conversation-prompt-line-height": "26px",
      "--conversation-small-text-size": "14px",
      "--conversation-code-block-text-size": "12px",
      "--conversation-message-gap": "22px",
      "--conversation-paragraph-gap": "12px",
      "--conversation-list-item-gap": "8px",
      "--conversation-composer-text-size": "16px",
      "--conversation-composer-line-height": "24px",
    });
  });

  it("今の大きさを数字で入れると、空欄と同じになる", () => {
    const blank = conversationLookVariables({ look: standardConversationLook, mobile: false, terminalFontStack: defaultStack });
    expect(conversationLookVariables({ look: look({ fontSize: 13 }), mobile: false, terminalFontStack: defaultStack })).toMatchObject({
      "--conversation-text-size": blank["--conversation-text-size"],
      "--conversation-line-height": blank["--conversation-line-height"],
      "--conversation-small-text-size": blank["--conversation-small-text-size"],
      "--conversation-composer-text-size": blank["--conversation-composer-text-size"],
    });
  });

  it("フォントサイズを選ぶと、PC でもスマホでも返事がその大きさになり、コードは比例する", () => {
    const desktop = conversationLookVariables({ look: look({ fontSize: 18 }), mobile: false, terminalFontStack: defaultStack });
    const mobile = conversationLookVariables({ look: look({ fontSize: 18 }), mobile: true, terminalFontStack: defaultStack });
    expect(desktop).toMatchObject({ "--conversation-text-size": "18px", "--conversation-small-text-size": "16.62px" });
    expect(mobile).toMatchObject({ "--conversation-text-size": "18px", "--conversation-small-text-size": "15.75px", "--conversation-code-block-text-size": "13.5px" });
  });

  it("行の高さは、選んだ行間の倍率とフォントサイズの積になる", () => {
    expect(conversationLookVariables({ look: look({ fontSize: 18, spacing: "relaxed" }), mobile: true, terminalFontStack: defaultStack })).toMatchObject({
      "--conversation-line-height": "35.1px",
      "--conversation-message-gap": "24px",
      "--conversation-paragraph-gap": "14px",
    });
    expect(conversationLookVariables({ look: look({ spacing: "compact" }), mobile: false, terminalFontStack: defaultStack })).toMatchObject({
      "--conversation-line-height": "18.85px",
      "--conversation-message-gap": "6px",
      "--conversation-paragraph-gap": "4px",
    });
  });

  it("小さいフォントサイズを選んでも、コードは 11px より小さくならない", () => {
    expect(conversationLookVariables({ look: look({ fontSize: 10 }), mobile: true, terminalFontStack: defaultStack })).toMatchObject({ "--conversation-small-text-size": "11px" });
  });

  it("スマホの入力欄は、選んだ大きさが 16px より小さくても 16px にする", () => {
    expect(conversationLookVariables({ look: look({ fontSize: 12 }), mobile: true, terminalFontStack: defaultStack })).toMatchObject({ "--conversation-composer-text-size": "16px" });
    expect(conversationLookVariables({ look: look({ fontSize: 12 }), mobile: false, terminalFontStack: defaultStack })).toMatchObject({ "--conversation-composer-text-size": "12px" });
  });

  it("大きな文字でも、1行の入力欄は 44px のまま、行が真ん中に来る", () => {
    const largest = conversationLookVariables({ look: look({ fontSize: 24 }), mobile: false, terminalFontStack: defaultStack });
    expect(largest).toMatchObject({ "--conversation-composer-line-height": "36px", "--conversation-composer-padding": "4px" });
  });

  it("幅は、選んだものの px になり、画面いっぱいでは上限を外す", () => {
    expect(conversationLookVariables({ look: look({ width: "narrow" }), mobile: false, terminalFontStack: defaultStack })["--conversation-width"]).toBe("560px");
    expect(conversationLookVariables({ look: look({ width: "wide" }), mobile: false, terminalFontStack: defaultStack })["--conversation-width"]).toBe("1100px");
    expect(conversationLookVariables({ look: look({ width: "full" }), mobile: false, terminalFontStack: defaultStack })["--conversation-width"]).toBe("none");
  });

  it("ターミナルと同じフォントを選ぶと、ターミナルのフォントの設定の字体になり、画面と同じなら画面の字体になる", () => {
    expect(conversationLookVariables({ look: look({ font: "terminal" }), mobile: false, terminalFontStack: fontStack("jetbrains-mono") })["--conversation-font"]).toMatch(/^"JetBrains Mono", /);
    expect(conversationLookVariables({ look: look({ font: "terminal" }), mobile: false, terminalFontStack: defaultStack })["--conversation-font"]).toContain("monospace");
    expect(conversationLookVariables({ look: standardConversationLook, mobile: false, terminalFontStack: fontStack("jetbrains-mono") })["--conversation-font"]).toBe("var(--app-font-family)");
  });
});
