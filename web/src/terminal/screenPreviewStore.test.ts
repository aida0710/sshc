import { describe, expect, it } from "vitest";
import type { ScreenPreview } from "./screenPreview";
import { createScreenPreviewStore } from "./screenPreviewStore";

function screenSaying(text: string): ScreenPreview {
  return { cols: 20, rows: [[{ text, bold: false, dim: false }]] };
}

describe("createScreenPreviewStore", () => {
  it("ターミナルがあるあいだは、読むたびに今の画面を返す", () => {
    const store = createScreenPreviewStore();
    let shown = "r100 $";
    store.register("\nr100", () => screenSaying(shown));

    shown = "r100 $ make";
    expect(store.read("\nr100")).toEqual(screenSaying("r100 $ make"));
  });

  it("ターミナルを片付けると、そのときの画面を残す", () => {
    const store = createScreenPreviewStore();
    let shown = "mirage $";
    const release = store.register("\nmirage", () => screenSaying(shown));
    release();

    shown = "never drawn";
    expect(store.read("\nmirage")).toEqual(screenSaying("mirage $"));
  });

  it("組み立て直したターミナルの登録は、前のターミナルを片付けても外れない", () => {
    const store = createScreenPreviewStore();
    const releaseFirst = store.register("\npelican", () => screenSaying("first"));
    store.register("\npelican", () => screenSaying("second"));
    releaseFirst();

    expect(store.read("\npelican")).toEqual(screenSaying("second"));
  });

  it("一覧から消えたセッションの残した画面を捨てる", () => {
    const store = createScreenPreviewStore();
    store.register("\nr100", () => screenSaying("r100"))();
    store.register("\ndunlin", () => screenSaying("dunlin"))();

    store.keepOnly(new Set(["\nr100"]));

    expect(store.read("\nr100")).toEqual(screenSaying("r100"));
    expect(store.read("\ndunlin")).toBeNull();
  });

  it("ターミナルを組み立てたことの無いセッションには、画面が無い", () => {
    expect(createScreenPreviewStore().read("\nr100")).toBeNull();
  });
});
