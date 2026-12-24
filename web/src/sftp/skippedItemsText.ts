import type { Translate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";

// SkipReason は、転送しなかった理由である。unusableName は、名前に使えない文字がある。unsendableKind は、sshcエンジンが送る
// コピー・移動とLocalとの転送で、ファイルとフォルダのほかの種類。undownloadableKind は、ブラウザへのダウンロードで、中身の
// 無い種類（リンク先のあるシンボリックリンクは、リンク先を受け取れる）。
export type SkipReason = "unusableName" | "unsendableKind" | "undownloadableKind";

const messageKeys: Record<SkipReason, MessageKey> = {
  unusableName: "sftp.manager.unusableNames",
  unsendableKind: "sftp.manager.unsendableKinds",
  undownloadableKind: "sftp.manager.undownloadableKinds",
};

// 知らせに並べる名前の数。全部並べると知らせが一覧を押しのけるので、残りは件数で言う。
const namesShown = 3;

// Unicode の「制御文字の記号」は、U+0000 から U+001F に対応する記号が U+2400 から並ぶ（改行は ␊）。
const controlPicturesStart = 0x2400;

// showControlCharacters は、名前の中の制御文字を、見える記号に替える。そのまま出すと、改行は空白に見え、どのファイルのことか
// 分からない。
function showControlCharacters(name: string): string {
  return name.replace(/[\u0000-\u001f]/g, (character) => String.fromCharCode(controlPicturesStart + character.charCodeAt(0)));
}

// skippedItemsText は、転送しなかった項目を、理由と件数と名前で伝える文である。無ければ空の文を返す。フォルダを外したら、
// 中を読まずに、フォルダを1件として数える。
export function skippedItemsText(t: Translate, reason: SkipReason, names: readonly string[]): string {
  if (names.length === 0) return "";
  const shown = names.slice(0, namesShown).map(showControlCharacters).join(", ");
  const rest = names.length - namesShown;
  return t(messageKeys[reason], {
    count: names.length,
    names: rest > 0 ? t("sftp.manager.skippedNamesMore", { names: shown, count: rest }) : shown,
  });
}
