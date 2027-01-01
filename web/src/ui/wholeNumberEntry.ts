import { literalTextEntry } from "./softKeyboard";

// wholeNumberEntry は、空欄にも意味（既定の値、自動など）がある整数の欄に付ける属性。打った字は wholeNumberOf で読む。
// type="number" にしないのは、数として読めない字が混ざる（「120-」「1024e」）と、ブラウザが欄の値を空文字で答えるため
// である。字が見えている欄を空欄と取り違え、誤りを出さずに保存済みの値を消してしまう。
export const wholeNumberEntry = { ...literalTextEntry, type: "text", inputMode: "numeric" } as const;

// wholeNumberOf は、打った字を整数として読む。整数でなければ NaN。Number() だけで読むと「1e2」や「0x10」も数になるので、
// 数字だけの字に限る。日本語入力のまま打った全角の数字は、半角と同じに読む。
export function wholeNumberOf(typed: string): number {
  const digits = typed.normalize("NFKC").trim();
  const value = /^\d+$/u.test(digits) ? Number(digits) : Number.NaN;
  return Number.isSafeInteger(value) ? value : Number.NaN;
}
