import { describe, expect, it } from "vitest";
import { defaultWordSeparators, operationOptions, standardTerminalOperation, storedOperation, terminalOperationOf } from "./terminalOperation";

describe("ターミナルのマウスとキーボードの振る舞い", () => {
  it("何も選んでいなければ、入力で一番下へ戻し、Alt+クリックでカーソルを動かし、Option は Meta にしない", () => {
    expect(terminalOperationOf({})).toEqual(standardTerminalOperation);
    expect(operationOptions(standardTerminalOperation)).toEqual({
      wordSeparator: defaultWordSeparators,
      scrollSensitivity: 1,
      scrollOnUserInput: true,
      macOptionIsMeta: false,
      altClickMovesCursor: true,
    });
  });

  it("単語の区切りを決めていれば、その文字だけで区切る", () => {
    expect(operationOptions({ ...standardTerminalOperation, wordSeparators: " /" }).wordSeparator).toBe(" /");
  });

  it("保存する形には、既定と違う項目だけを入れる", () => {
    expect(storedOperation(standardTerminalOperation)).toEqual({});
    expect(storedOperation({ wordSeparators: " /", scrollSensitivity: 3, scrollOnInput: false, macOptionIsMeta: true, altClickMovesCursor: false }))
      .toEqual({ wordSeparators: " /", scrollSensitivity: 3, scrollOnInput: false, macOptionIsMeta: true, altClickMovesCursor: false });
  });

  it("保存した形を読むと、保存する前の振る舞いに戻る", () => {
    const operation = { wordSeparators: "", scrollSensitivity: 0.5, scrollOnInput: false, macOptionIsMeta: true, altClickMovesCursor: true };

    expect(terminalOperationOf(storedOperation(operation))).toEqual(operation);
  });
});
