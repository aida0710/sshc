// ダウンロードしたフォントを CSS で指す名前。PC に入っている同じフォントと取り違えないよう、頭に sshc を付ける。
// 設定に保存する名前だけから決まるので、フォントの一覧を画面に写しておかなくてよい。まだ登録していない名前を書いた
// 並びは、ブラウザが次のフォントで描く。

// 設定に保存するフォントの名前の形。sshc エンジンの決まり（application.interfaceFontNamePattern）と同じ。
const fontNamePattern = /^[a-z0-9-]{1,32}$/;

export function isFontName(name: string): boolean {
  return fontNamePattern.test(name);
}

export function downloadedFontFamily(name: string): string {
  return `sshc ${name}`;
}
