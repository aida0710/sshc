import { messages, type MessageKey } from "./messages";

// wordingInEveryLanguage は、key の文を、画面で選べるすべての言語で返す。組み込みのプリセットなどの名前は、言語を切り替えると
// 表示が変わるので、ほかの言語の名前もユーザーが付けないようにするのに使う。
export function wordingInEveryLanguage(key: MessageKey): string[] {
  return Object.values(messages).map((catalogue) => catalogue[key]);
}
