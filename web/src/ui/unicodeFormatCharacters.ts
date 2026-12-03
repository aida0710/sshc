// Unicode の書式文字（一般カテゴリの Cf）は、画面に形を持たないか、まわりの文字の並ぶ順を変える。実行する前に
// 見せる文字（貼り付けの確認など）では、そのまま描くと、実際に送る文字と違って見える。

// 双方向制御文字は、ブラウザが描くときに、まわりの文字の並ぶ順を入れ替える。ターミナルは入れ替えないので、
// 確認の画面で見た順とプログラムが受け取る順が食い違う。
const bidirectionalControl = /\p{Bidi_Control}/u;
const formatCharacter = /^\p{Cf}$/u;

export function hasBidirectionalControl(text: string): boolean {
  return bidirectionalControl.test(text);
}

// escapeFormatCharacter は、1つのコードポイントの文字を、書式文字なら \u{2067} の形にし、ほかはそのまま返す。
export function escapeFormatCharacter(character: string): string {
  if (!formatCharacter.test(character)) return character;
  return `\\u{${(character.codePointAt(0) ?? 0).toString(16)}}`;
}
