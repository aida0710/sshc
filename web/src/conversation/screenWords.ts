const outsideASCII = /[^\p{ASCII}]/gu;

// lettersAndNumbers は、文 text の字と数字だけを残す。画面の文は、折り返し、飾り、省略の「…」で、空白と記号が元の文と変わる。
function lettersAndNumbers(text: string): string {
  return text.replace(/[^\p{L}\p{N}]/gu, "");
}

// comparedWords は、画面の文 shown と、比べる相手の文 original を、字と数字だけにする。UTF-8 でないロケールの tmux は、ASCII の
// 外の字を "_" と描くので、画面の文に ASCII の字しか無ければ、相手の文も ASCII の字だけを残す。
function comparedWords(shown: string, original: string): { shownWords: string; originalWords: string } {
  const shownWords = lettersAndNumbers(shown);
  const originalWords = lettersAndNumbers(original);
  const drawnInASCII = shownWords.search(outsideASCII) === -1;
  return { shownWords, originalWords: drawnInASCII ? originalWords.replace(outsideASCII, "") : originalWords };
}

// hasSameWords は、画面の文 shown が、文 original を描いたものかを返す。
export function hasSameWords(shown: string, original: string): boolean {
  const { shownWords, originalWords } = comparedWords(shown, original);
  return shownWords === originalWords;
}

// beginsWithShownWords は、文 original が、画面の文 shown で始まるかを返す。折り返した文の1行目から見分けるのに使う。
export function beginsWithShownWords(original: string, shown: string): boolean {
  const { shownWords, originalWords } = comparedWords(shown, original);
  return originalWords.startsWith(shownWords);
}

// beginsWithOriginalWords は、画面の文 shown が、文 original で始まるかを返す。終わりを落とした文から見分けるのに使う。
export function beginsWithOriginalWords(shown: string, original: string): boolean {
  const { shownWords, originalWords } = comparedWords(shown, original);
  // 比べる字の残らない文は、どの文の始まりにも合ってしまうので、画面の文にも残らないときだけ合うとみなす。
  return originalWords === "" ? shownWords === "" : shownWords.startsWith(originalWords);
}
