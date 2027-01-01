import { useCallback } from "react";
import type { CodeMessages } from "../i18n/codeText";
import { useTranslate, type Values } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { useAsyncOperation } from "../ui/useAsyncOperation";
import { keyRefusalText } from "./keyRefusals";

// KeyOperationRefused is a failure the Keys screen can already name: the
// engine answered but refused, or a precondition did not hold. Its message is
// shown in place of the operation's general failure message.
export class KeyOperationRefused extends Error {
  constructor(
    readonly messageKey: MessageKey,
    readonly values?: Values,
  ) {
    super(messageKey);
    this.name = "KeyOperationRefused";
  }
}

// RunKeyOperation は、鍵の画面の操作を1つ実行する。始めるときに前の操作の失敗を消し、work が失敗したら理由を出す。
// 理由は、work が KeyOperationRefused で言ったものか、sshcエンジンの code の文で、どちらも分からなければ
// failedMessage になる。返す値は、work が成功したか。
export type RunKeyOperation = (
  work: () => Promise<void>,
  failedMessage: MessageKey,
  options?: KeyRefusalOptions,
) => Promise<boolean>;

type KeyRefusalOptions = {
  // reasons は、この操作だけの code の文。どの操作にも共通のもの（keyRefusals.ts）は書かなくてよい。
  reasons?: CodeMessages;
  // showAtField は、断られた理由を入力欄の下に出したら true を返す。そのときは通知に重ねて出さない。
  showAtField?: (error: unknown) => boolean;
};

// useKeyOperation gives every operation of the Keys screen the one failure
// notice the screen shows, so no operation leaves an earlier failure standing
// after it succeeds.
export function useKeyOperation() {
  const t = useTranslate();
  const { error, fail, clearError, run } = useAsyncOperation();
  const runKeyOperation = useCallback<RunKeyOperation>(
    (work, failedMessage, { reasons, showAtField } = {}) =>
      run(work, {
        describe: (caught) => {
          if (caught instanceof KeyOperationRefused) return t(caught.messageKey, caught.values);
          if (showAtField?.(caught) === true) return "";
          return keyRefusalText(t, caught, { failedMessage, reasons });
        },
      }),
    [run, t],
  );
  return { failure: error, fail, clearFailure: clearError, run: runKeyOperation };
}
