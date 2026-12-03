// invisibleCharacter は、画面に何も描かれないか、前後の文字の並びや見え方を変える文字である。書式の文字（双方向の
// 制御、幅の無い文字）、行と段落の区切り、改行とタブのほかの制御文字。
const invisibleCharacter = /[\p{Cf}\p{Zl}\p{Zp}]|[^\P{Cc}\n\t]/gu;

// revealInvisibleCharacters は、不可視文字を <U+202E> の形に置き換える。ブラウザは双方向の制御文字に従って文字を
// 並べ替えて描くので、そのままでは、実行されるコマンドと違う並びに見える。
export function revealInvisibleCharacters(text: string): string {
  return text.replace(invisibleCharacter, (character) => `<U+${(character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}>`);
}
