import type { FieldEdit, FormField } from "../api/config";
import { forwardKindForKeyword } from "../forwarding/portForwarding";

// 転送・その他のタブは、Host ブロックのディレクティブを2つの節に分けて出す。
export type AdvancedPart = "forwards" | "other";

// 基本のタブが自分の欄で編集するディレクティブ。ここには出さない。ただし2回書かれているものは、
// 基本のタブが2つ目を出せないので、消せるようにその他の設定に残す。
const basicFormKeywords = new Set(["hostname", "user", "port", "identityfile", "proxyjump"]);

function isForwardKeyword(keyword: string): boolean {
  return forwardKindForKeyword(keyword) !== undefined;
}

function partOf(field: FormField): AdvancedPart | null {
  if (isForwardKeyword(field.keyword)) return "forwards";
  if (basicFormKeywords.has(field.keyword.toLowerCase()) && field.duplicate !== true) return null;
  return "other";
}

export function fieldsIn(fields: readonly FormField[], part: AdvancedPart): FormField[] {
  return fields.filter((field) => partOf(field) === part);
}

export function isForwardAddition(edit: FieldEdit): boolean {
  return edit.action === "add" && isForwardKeyword(edit.keyword ?? "");
}

// forwardEnds は、転送の値を、待ち受けと転送先に分ける（SOCKS プロキシには転送先が無い）。
export function forwardEnds(values: readonly string[]): { listen: string; target: string } {
  return { listen: values[0] ?? "", target: values.slice(1).join(" ") };
}
