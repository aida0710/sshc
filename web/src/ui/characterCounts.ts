// japaneseCharacterBytes は、日本語の1文字の、UTF-8でのバイト数である。
const japaneseCharacterBytes = 3;

// characterCountsWithin は、バイトの数の上限 maxBytes を、画面の文に入れる文字の数にする。count は英数字、japaneseCount は
// 日本語で入力できる文字の数である。
export function characterCountsWithin(maxBytes: number): { count: number; japaneseCount: number } {
  return { count: maxBytes, japaneseCount: Math.floor(maxBytes / japaneseCharacterBytes) };
}
