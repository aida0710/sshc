import type { HistoryEntry } from "../api/config";

// 書き込みの途中に作る一時ファイルの名前の始まり（internal/storage の temporaryPrefix）。
const temporaryPrefix = ".sshc-";

// leftoverTemporaryFiles は、破棄した変更 transactionId の一時ファイルのうち、フォルダが移動されたために消せたかを確かめ
// られなかったもののパスを返す。sshc エンジンは、それらを破棄の履歴に、対象のファイルと並べて残す。
export function leftoverTemporaryFiles(entries: readonly HistoryEntry[], transactionId: string): string[] {
  const discarded = entries.find((entry) => entry.id === transactionId && entry.operation === "history.discard");
  return (discarded?.paths ?? []).filter((path) => path.slice(path.lastIndexOf("/") + 1).startsWith(temporaryPrefix));
}
