// kitty の画像の置き場所文字は、画像の1マス分を表すふつうの文字である。後ろに付く結合文字が、画像の中の行と列を表す。
// 字として読めるものではないので、コピーや検索に使う文字からは除く。
// https://sw.kovidgoyal.net/kitty/graphics-protocol/#unicode-placeholders
export const kittyPlaceholder = 0x10eeee;

const endOfLinePlaceholders = /(?:\u{10eeee}\p{M}*)+ *$/gmu;
const placeholders = /\u{10eeee}\p{M}*/gu;

// withoutKittyPlaceholders は、置き場所文字を、画面に見えるとおりの空白にする。行の終わりの空白は、xterm.js が行の
// 終わりの空いたマスを返さないのに合わせて残さない。
export function withoutKittyPlaceholders(text: string): string {
  return text.replace(endOfLinePlaceholders, "").replace(placeholders, " ");
}
