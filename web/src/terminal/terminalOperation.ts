import type { ITerminalOptions } from "@xterm/xterm";
import type { components } from "../api/schema";

// マウスとキーボードでターミナルを操作したときの振る舞い（単語の選び方、ホイールの速さ、入力で一番下へ戻すか、
// Option と Alt の扱い）を、プリセットから決め、xterm.js のオプションに直す。

type StoredOperation = Pick<components["schemas"]["EmbeddedTerminal"],
  "wordSeparators" | "scrollSensitivity" | "scrollOnInput" | "macOptionIsMeta" | "altClickMovesCursor">;

// xterm.js が既定で単語の区切りにする文字（空白、括弧、引用符）。
export const defaultWordSeparators = " ()[]{}',\"`";

// ホイールの倍率の選択肢。1 が xterm.js の既定である。
export const scrollSensitivities = [0.5, 1, 2, 3, 5] as const;

export type TerminalOperation = {
  // wordSeparators は、単語の区切りにする文字。空なら defaultWordSeparators。
  readonly wordSeparators: string;
  readonly scrollSensitivity: number;
  readonly scrollOnInput: boolean;
  readonly macOptionIsMeta: boolean;
  readonly altClickMovesCursor: boolean;
};

// 何も選んでいないときの振る舞い。xterm.js の既定と同じ値である。
export const standardTerminalOperation: TerminalOperation = {
  wordSeparators: "",
  scrollSensitivity: 1,
  scrollOnInput: true,
  macOptionIsMeta: false,
  altClickMovesCursor: true,
};

export function terminalOperationOf(settings: StoredOperation): TerminalOperation {
  return {
    wordSeparators: settings.wordSeparators ?? "",
    scrollSensitivity: settings.scrollSensitivity ?? standardTerminalOperation.scrollSensitivity,
    scrollOnInput: settings.scrollOnInput ?? true,
    macOptionIsMeta: settings.macOptionIsMeta ?? false,
    altClickMovesCursor: settings.altClickMovesCursor ?? true,
  };
}

// storedOperation は、operation のうち既定と違う項目だけを、保存する形で返す。
export function storedOperation(operation: TerminalOperation): StoredOperation {
  return {
    ...(operation.wordSeparators === "" ? {} : { wordSeparators: operation.wordSeparators }),
    ...(operation.scrollSensitivity === standardTerminalOperation.scrollSensitivity ? {} : { scrollSensitivity: operation.scrollSensitivity }),
    ...(operation.scrollOnInput ? {} : { scrollOnInput: false }),
    ...(operation.macOptionIsMeta ? { macOptionIsMeta: true } : {}),
    ...(operation.altClickMovesCursor ? {} : { altClickMovesCursor: false }),
  };
}

type OperationOptions = Required<Pick<ITerminalOptions,
  "wordSeparator" | "scrollSensitivity" | "scrollOnUserInput" | "macOptionIsMeta" | "altClickMovesCursor">>;

export function operationOptions(operation: TerminalOperation): OperationOptions {
  return {
    wordSeparator: operation.wordSeparators === "" ? defaultWordSeparators : operation.wordSeparators,
    scrollSensitivity: operation.scrollSensitivity,
    scrollOnUserInput: operation.scrollOnInput,
    macOptionIsMeta: operation.macOptionIsMeta,
    altClickMovesCursor: operation.altClickMovesCursor,
  };
}
