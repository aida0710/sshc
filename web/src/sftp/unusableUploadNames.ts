import type { Translate } from "../i18n/context";

// 知らせに並べる名前の数。全部並べると知らせが一覧を押しのけるので、残りは件数で言う。
const namesShown = 3;

// Unicode の「制御文字の記号」は、U+0000 から U+001F に対応する記号が U+2400 から並ぶ（改行は ␊）。
const controlPicturesStart = 0x2400;

// showControlCharacters は、名前の中の制御文字を、見える記号に替える。そのまま出すと、改行は空白に見え、どのファイルのことか
// 分からない。
function showControlCharacters(name: string): string {
  return name.replace(/[\u0000-\u001f]/g, (character) => String.fromCharCode(controlPicturesStart + character.charCodeAt(0)));
}

// unusableUploadNamesText は、名前に使えない文字があってアップロードしなかった項目を、件数と名前で伝える文である。
// フォルダの名前に使えない文字があれば、中を読まずに、フォルダを1件として数える。
export function unusableUploadNamesText(t: Translate, names: readonly string[]): string {
  const shown = names.slice(0, namesShown).map(showControlCharacters).join(", ");
  const rest = names.length - namesShown;
  return t("sftp.manager.unusableNames", {
    count: names.length,
    names: rest > 0 ? t("sftp.manager.unusableNamesMore", { names: shown, count: rest }) : shown,
  });
}
