import { describe, expect, it, vi } from "vitest";
import { connectModelValue } from "./modelValue";

const byteOrderMark = "\uFEFF";

// fakeModel は、Monaco のモデルの、文の持ち方だけを真似る。改行コードは多いほうに統一し、BOM は分けて持つ。
function fakeModel(initial: string) {
  let mark = "";
  let text = "";
  const listeners: ((event: { isFlush: boolean }) => void)[] = [];
  function hold(value: string) {
    mark = value.startsWith(byteOrderMark) ? byteOrderMark : "";
    const breaks = value.match(/\r\n|\r|\n/g) ?? [];
    const withReturn = breaks.filter((found) => found !== "\n").length;
    text = value.slice(mark.length).replace(/\r\n|\r|\n/g, withReturn > breaks.length / 2 ? "\r\n" : "\n");
  }
  hold(initial);
  return {
    getValue: (_eol?: undefined, preserveBOM = false) => (preserveBOM ? mark : "") + text,
    setValue: vi.fn((value: string) => {
      hold(value);
      listeners.forEach((listener) => listener({ isFlush: true }));
    }),
    onDidChangeContent(listener: (event: { isFlush: boolean }) => void) {
      listeners.push(listener);
      return { dispose: () => void listeners.splice(listeners.indexOf(listener), 1) };
    },
    // edit は、ユーザーが打って文が変わったことにする。
    edit(change: (shown: string) => string) {
      text = change(text);
      listeners.forEach((listener) => listener({ isFlush: false }));
    },
  };
}

function connected(value: string) {
  const model = fakeModel(value);
  const onChange = vi.fn<(value: string) => void>();
  return { model, onChange, modelValue: connectModelValue(model, value, onChange) };
}

describe("connectModelValue", () => {
  it.each([
    ["改行コードが混在する文", "Host r100\n\tUser aida\r\n\tPort 22\n"],
    ["BOM付きの文", `${byteOrderMark}Host r100\n`],
  ])("%sを開いただけでは、変わったと知らせず、モデルも入れ直さない", (_, value) => {
    const { model, onChange, modelValue } = connected(value);

    modelValue.follow(value);

    expect(onChange).not.toHaveBeenCalled();
    expect(model.setValue).not.toHaveBeenCalled();
  });

  it("打つと、BOMと触っていない行の改行コードを残した文を知らせる", () => {
    const { model, onChange } = connected(`${byteOrderMark}Host r100\n\tUser aida\r\n\tPort 22\n`);

    model.edit((shown) => `${shown}# x\n`);

    expect(onChange).toHaveBeenLastCalledWith(`${byteOrderMark}Host r100\n\tUser aida\r\n\tPort 22\n# x\n`);
  });

  it("離れた2か所を続けて打っても、あいだの行の改行コードは残る", () => {
    const { model, onChange } = connected("a\nb\r\nc\nd\n");

    model.edit((shown) => shown.replace("a\n", "a1\na2\n"));
    model.edit((shown) => `${shown}e\n`);

    expect(onChange).toHaveBeenLastCalledWith("a1\na2\nb\r\nc\nd\ne\n");
  });

  it("消した行を元に戻すと、開いたときの文に戻る", () => {
    const { model, onChange } = connected("a\nb\r\nc\n");

    model.edit((shown) => shown.replace("b\n", ""));
    model.edit((shown) => shown.replace("c\n", "b\nc\n"));

    expect(onChange).toHaveBeenLastCalledWith("a\nb\r\nc\n");
  });

  it("改行コードがそろっている文は、打ったまま知らせる", () => {
    const { model, onChange } = connected("a\r\nb\r\n");

    model.edit((shown) => `${shown}c\r\n`);

    expect(onChange).toHaveBeenLastCalledWith("a\r\nb\r\nc\r\n");
  });

  it("親が置いた文はモデルに入れ、変わったとは知らせない", () => {
    const { model, onChange, modelValue } = connected("a\nb\r\n");

    modelValue.follow("a\r\nb\nc\n");

    expect(model.getValue()).toBe("a\nb\nc\n");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("打っている途中に古い知らせがvalueとして戻っても、あとから打った分を消さない", () => {
    const { model, modelValue } = connected("a\nb\r\n");

    model.edit((shown) => `${shown}x`);
    model.edit((shown) => `${shown}y`);
    modelValue.follow("a\nb\r\nx");

    expect(model.getValue()).toBe("a\nb\nxy");
  });

  it("破棄して開いたときの文に戻すと、モデルもその文に戻る", () => {
    const { model, modelValue } = connected("a\nb\r\n");

    model.edit((shown) => `${shown}x`);
    modelValue.follow("a\nb\r\nx");
    modelValue.follow("a\nb\r\n");

    expect(model.getValue()).toBe("a\nb\n");
  });
});
