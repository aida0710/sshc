// CodeLoadError は、画面の部品のコード（/assets/ のファイル）を読み込めなかったことを表す。読み込みの失敗の文はブラウザごとに
// 違うので、文では見分けず、読み込む側（lazyWithPreload）が失敗をこれで包む。
export class CodeLoadError extends Error {
  constructor(cause: unknown) {
    super("the code of a screen could not be loaded", { cause });
    this.name = "CodeLoadError";
  }
}
