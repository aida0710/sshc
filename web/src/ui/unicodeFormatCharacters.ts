// Unicode の書式文字（一般カテゴリの Cf）は、画面に形を持たないか、まわりの文字の並ぶ順を変える。実行する前に
// 見せる文字（貼り付けの確認など）では、そのまま描くと、実際に送る文字と違って見える。

// 双方向制御文字は、ブラウザが描くときに、まわりの文字の並ぶ順を入れ替える。ターミナルは入れ替えないので、
// 確認の画面で見た順とプログラムが受け取る順が食い違う。
const bidirectionalControl = /\p{Bidi_Control}/u;
const formatCharacter = /^\p{Cf}$/u;

export function hasBidirectionalControl(text: string): boolean {
  return bidirectionalControl.test(text);
}

// withoutBidirectionalControls は、text から双方向制御文字を取り除く。
export function withoutBidirectionalControls(text: string): string {
  return text.replace(/\p{Bidi_Control}/gu, "");
}

// escapeFormatCharacter は、1つのコードポイントの文字を、書式文字なら \u{2067} の形にし、ほかはそのまま返す。
export function escapeFormatCharacter(character: string): string {
  if (!formatCharacter.test(character)) return character;
  return `\\u{${(character.codePointAt(0) ?? 0).toString(16)}}`;
}

// invisibleCharacter は、画面に何も描かれないか、前後の文字の並びや見え方を変える文字である。書式の文字に加えて、
// 行と段落の区切りと、改行とタブのほかの制御文字を含む。許可のカードのように、プログラムが実行する前の文を
// 見せる所で使う。
const invisibleCharacter = /[\p{Cf}\p{Zl}\p{Zp}]|[^\P{Cc}\n\t]/gu;

// revealInvisibleCharacters は、不可視文字を <U+202E> の形に置き換える。ブラウザは双方向の制御文字に従って文字を
// 並べ替えて描くので、そのままでは、実行されるコマンドと違う並びに見える。
export function revealInvisibleCharacters(text: string): string {
  return text.replace(invisibleCharacter, (character) => `<U+${(character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}>`);
}
