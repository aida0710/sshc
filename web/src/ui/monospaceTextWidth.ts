// 等幅のフォントで出す文字の幅を、描かずに見積もる。文字の数だけでは、全角の字や絵文字の幅が足りない。

// 同梱の JetBrains Mono と、システムの等幅のフォントの、半角の字の幅（em）。
const narrowCharacterEms = 0.6;
// 等幅のフォントに無く、画面のフォントで描く全角の字の幅（em）。
const wideCharacterEms = 1;
// 絵文字の幅（em）。OS の絵文字のフォントは、全角の字より広い。
const emojiEms = 1.25;
// Unicode で幅の広い字が始まる所（ハングル字母）。これより後ろには半角の字もあるが、広いほうに見積もれば切れない。
const firstWideCodePoint = 0x1100;

function characterEms(character: string): number {
  if (/\p{Extended_Pictographic}/u.test(character)) return emojiEms;
  return character.codePointAt(0)! < firstWideCodePoint ? narrowCharacterEms : wideCharacterEms;
}

// monospaceTextEms は、等幅のフォントで出した text の幅を、字の大きさの何倍（em）かで返す。
export function monospaceTextEms(text: string): number {
  return Array.from(text).reduce((ems, character) => ems + characterEms(character), 0);
}

// wideCharacterCount は、text のうち、半角の字より幅の広い字（全角の字と絵文字）の数を返す。同梱の等幅のフォントに
// 無い字なので、OS のフォントで描かれる。
export function wideCharacterCount(text: string): number {
  return Array.from(text).filter((character) => characterEms(character) > narrowCharacterEms).length;
}
