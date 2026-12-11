import { defaultStack, fontStack } from "../ui/monospaceFonts";

// ターミナルの字のフォントの選び方（用意したフォントの名前か、名前で書いたフォントの並び）と、それを CSS と xterm.js
// に渡すフォントの並びに直す決まり。

export type TerminalFontChoice = {
  // name は、用意したフォント（monospaceFonts）の名前。空ならシステムの等幅フォント。
  readonly name: string;
  // family は、名前で書いたフォントの並び（「Cascadia Code, Consolas」）。空でなければ name より先に使う。
  readonly family: string;
};

// 名前に使える字。sshc エンジンの決まり（application.isFontFamilyList）と同じにする。引用符やセミコロンを通さないので、
// 並びを書いた CSS や canvas のフォントの文の区切りを変えられない。
const fontNameCharacters = /[^\p{L}\p{N} _.,-]/gu;

// fontFamilyInput は、欄に打った文字から、名前に使えない字を除いたもの。
export function fontFamilyInput(typed: string): string {
  return typed.replace(fontNameCharacters, "");
}

// fontFamilyNames は、並びの名前（前後の空白を除き、空の名前を落としたもの）。
function fontFamilyNames(list: string): string[] {
  return list.split(",").map((name) => name.trim()).filter((name) => name !== "");
}

// storedFontFamily は、欄の並びを保存する形（「名前, 名前」）にしたもの。名前が無ければ空。
export function storedFontFamily(list: string): string {
  return fontFamilyNames(fontFamilyInput(list)).join(", ");
}

// terminalFontStack は、選び方を、CSS と xterm.js に渡すフォントの並びにしたもの。名前で書いた並びは、名前ごとに
// 引用符で囲む（数字で始まる名前も1つの名前として読ませる）。並びのフォントが無い字は、既定の並びのフォントで描く。
export function terminalFontStack(choice: TerminalFontChoice): string {
  const names = fontFamilyNames(choice.family);
  if (names.length === 0) return fontStack(choice.name);
  return `${names.map((name) => `"${name}"`).join(", ")}, ${defaultStack}`;
}

// chosenFont は、選び方が、システムの等幅フォントのままではないか。
export function chosenFont(choice: TerminalFontChoice): boolean {
  return choice.name !== "" || fontFamilyNames(choice.family).length > 0;
}
