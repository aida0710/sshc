import { afterEach, describe, expect, it } from "vitest";
import { keepArrowKeysInTextFields } from "./textFieldArrowKeys";

let release: () => void = () => undefined;

afterEach(() => {
  release();
  document.body.replaceChildren();
});

// pressIn は、打ちかけの文 value の、caret の位置にカーソルがある欄でキーを押し、ブラウザの既定の動き（Android では
// 隣の部品へのフォーカスの移動）が止められたかを返す。
function pressIn(field: HTMLTextAreaElement | HTMLInputElement, { value, caret, key, ...modifiers }: { value: string; caret: number | [number, number]; key: string } & KeyboardEventInit): boolean {
  release();
  release = keepArrowKeysInTextFields(document);
  document.body.append(field);
  field.value = value;
  const [start, end] = typeof caret === "number" ? [caret, caret] : caret;
  field.setSelectionRange(start, end);
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...modifiers });
  field.dispatchEvent(event);
  return event.defaultPrevented;
}

const textarea = () => document.createElement("textarea");

describe("keepArrowKeysInTextFields", () => {
  it("文末で右か下を押しても、キーを欄の外へ出さない", () => {
    expect(pressIn(textarea(), { value: "make test", caret: 9, key: "ArrowRight" })).toBe(true);
    expect(pressIn(textarea(), { value: "make test", caret: 9, key: "ArrowDown" })).toBe(true);
    expect(pressIn(textarea(), { value: "", caret: 0, key: "ArrowRight" })).toBe(true);
  });

  it("文頭で左か上を押しても、キーを欄の外へ出さない", () => {
    expect(pressIn(textarea(), { value: "make test", caret: 0, key: "ArrowLeft" })).toBe(true);
    expect(pressIn(textarea(), { value: "make test", caret: 0, key: "ArrowUp" })).toBe(true);
  });

  it("カーソルを動かせるあいだは、矢印キーをブラウザに任せる", () => {
    expect(pressIn(textarea(), { value: "make test", caret: 4, key: "ArrowRight" })).toBe(false);
    expect(pressIn(textarea(), { value: "make test", caret: 4, key: "ArrowLeft" })).toBe(false);
    expect(pressIn(textarea(), { value: "make\ntest", caret: 2, key: "ArrowDown" })).toBe(false);
    // 文末まで選んでいるときの右は、選択を外してカーソルを文末に置く。
    expect(pressIn(textarea(), { value: "make test", caret: [5, 9], key: "ArrowRight" })).toBe(false);
  });

  it("1行の入力欄でも同じに止める", () => {
    const input = document.createElement("input");
    expect(pressIn(input, { value: "pelican", caret: 7, key: "ArrowRight" })).toBe(true);
    expect(pressIn(input, { value: "pelican", caret: 3, key: "ArrowRight" })).toBe(false);
  });

  it("候補の一覧を持つ欄では、文末の下で一覧を開けるように、キーをブラウザに任せる", () => {
    const options = Object.assign(document.createElement("datalist"), { id: "connection-names" });
    document.body.append(options);
    const input = document.createElement("input");
    input.setAttribute("list", "connection-names");
    expect(pressIn(input, { value: "pel", caret: 3, key: "ArrowDown" })).toBe(false);
  });

  it("修飾キーを押した矢印と、矢印でないキーには触らない", () => {
    expect(pressIn(textarea(), { value: "make test", caret: 0, key: "ArrowLeft", altKey: true })).toBe(false);
    expect(pressIn(textarea(), { value: "make test", caret: 9, key: "ArrowRight", ctrlKey: true })).toBe(false);
    expect(pressIn(textarea(), { value: "make test", caret: 9, key: "Tab" })).toBe(false);
  });

  it("文字を打つ欄でないものの矢印キーには触らない", () => {
    release = keepArrowKeysInTextFields(document);
    const button = document.createElement("button");
    const checkbox = Object.assign(document.createElement("input"), { type: "checkbox" });
    document.body.append(button, checkbox);
    for (const element of [button, checkbox]) {
      const event = new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true });
      element.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
  });
});
