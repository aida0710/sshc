import { describe, expect, it } from "vitest";
import { isReturnedPrompt } from "./returnedPrompt";

const shown = (text: string, rowsAbove = 0) => ({ text, rowsAbove });
const image = new Blob(["png"], { type: "image/png" });

describe("isReturnedPrompt", () => {
  it("幅で折り返して戻った文は、送った文である", () => {
    expect(isReturnedPrompt(shown("並び順を直して、\nテストも足して"), { text: "並び順を直して、テストも足して", images: [] })).toBe(true);
  });

  it("印に替わって戻った長い文は、印の前後が合えば、送った文である", () => {
    const text = `これを見て\n${"エラーの行\n".repeat(20)}どう直す？`;
    expect(isReturnedPrompt(shown("これを見て [Pasted text #2 +19 lines]\nどう直す？"), { text, images: [] })).toBe(true);
    expect(isReturnedPrompt(shown("[Pasted text #1 +20 lines]"), { text, images: [] })).toBe(true);
    expect(isReturnedPrompt(shown("別の依頼 [Pasted text #2 +19 lines]"), { text, images: [] })).toBe(false);
  });

  it("収まらずに始めの行が隠れた文は、見えている終わりの行が合えば、送った文である", () => {
    const text = "並び順を直して。".repeat(40) + "テストも足して。";
    expect(isReturnedPrompt(shown("直して。並び順を直して。テ\nストも足して。", 16), { text, images: [] })).toBe(true);
    expect(isReturnedPrompt(shown("直して。並び順を直して。テ\nストも足して。"), { text, images: [] })).toBe(false);
    expect(isReturnedPrompt(shown("ターミナルで打った文", 16), { text, images: [] })).toBe(false);
  });

  it("ほかの文は、送った文ではない", () => {
    expect(isReturnedPrompt(shown("ターミナルで打った文"), { text: "並び順を直して", images: [] })).toBe(false);
  });

  it("画像の印は、渡した画像と同じ数のときだけ、送ったものである", () => {
    expect(isReturnedPrompt(shown("[Image #3] この画面を直して"), { text: "この画面を直して", images: [image] })).toBe(true);
    expect(isReturnedPrompt(shown("[Image #3] この画面を直して"), { text: "この画面を直して", images: [] })).toBe(false);
  });
});
