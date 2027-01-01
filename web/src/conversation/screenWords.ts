// 画面の文は、折り返し、飾り、省略の「…」、tmux の置き換え（UTF-8 でないロケールでは、描けない字を "_" にする）で、空白と
// 記号が元の文と変わる。元の文と比べるときは、字と数字だけを見る。
function lettersAndNumbers(text: string): string {
  return text.replace(/[^\p{L}\p{N}]/gu, "");
}

// hasSameWords は、画面の文 shown が、文 original を描いたものかを返す。
export function hasSameWords(shown: string, original: string): boolean {
  return lettersAndNumbers(shown) === lettersAndNumbers(original);
}

// beginsWithShownWords は、文 original が、画面の文 shown で始まるかを返す。折り返した文の1行目から見分けるのに使う。
export function beginsWithShownWords(original: string, shown: string): boolean {
  return lettersAndNumbers(original).startsWith(lettersAndNumbers(shown));
}
