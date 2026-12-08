import { describe, expect, it } from "vitest";
import { keyboardSlideOffset } from "./keyboardSlide";

// 20px の行が30行（600px）の画面を、キーボードの上に残った 300px（15行）で見せる。
const phone = { restingHeight: 600, visibleHeight: 300, screenTop: 0, cellHeight: 20 };

describe("keyboardSlideOffset", () => {
  it("slides a screen full to the bottom up until its last line sits on the keyboard", () => {
    expect(keyboardSlideOffset({ ...phone, cursorRow: 29, lastTextRow: 29 })).toBe(300);
  });

  it("leaves a prompt near the top where it is", () => {
    expect(keyboardSlideOffset({ ...phone, cursorRow: 3, lastTextRow: 3 })).toBe(0);
  });

  it("slides only as far as the last line of text below the cursor needs", () => {
    // Claude Code の入力欄（カーソル）の下に、ステータスの行が2行ある。
    expect(keyboardSlideOffset({ ...phone, cursorRow: 18, lastTextRow: 20 })).toBe(120);
  });

  it("keeps the cursor's row in sight when the text below it cannot fit as well", () => {
    expect(keyboardSlideOffset({ ...phone, cursorRow: 5, lastTextRow: 29 })).toBe(100);
  });

  it("never slides past the bottom of the screen", () => {
    expect(keyboardSlideOffset({ ...phone, screenTop: 8, cursorRow: 29, lastTextRow: 29 })).toBe(300);
  });

  it("counts the padding above the rows", () => {
    expect(keyboardSlideOffset({ ...phone, screenTop: 8, cursorRow: 15, lastTextRow: 15 })).toBe(28);
  });

  it("follows the cursor on an empty screen", () => {
    expect(keyboardSlideOffset({ ...phone, cursorRow: 20, lastTextRow: -1 })).toBe(120);
  });
});
