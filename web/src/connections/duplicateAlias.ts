import type { Problem } from "../api/client";
import type { Translate } from "../i18n/context";
import { nameProblemMessage } from "../ui/nameProblemMessage";

// duplicateAliasOf は、複製した接続先に付ける名前を返す。同じ名前がすでにあるか、名前が長すぎれば sshcエンジンが断る。
export function duplicateAliasOf(alias: string): string {
  return `${alias}-copy`;
}

// duplicateRefusalMessage は、複製した接続先の名前（copy）のために複製を断られたときの文を返す（ほかの理由なら ""）。
// 名前は sshc が付けたもので、ユーザーは入力していない。どの名前がなぜ使用できないかを文に入れる。
export function duplicateRefusalMessage(t: Translate, rejected: Problem, copy: string): string {
  if (rejected.code === "alias_already_declared") return t("conn.duplicateAliasTaken", { alias: copy });
  const reason = nameProblemMessage(t, "connection", copy);
  return reason === "" ? "" : t("conn.duplicateNameRefused", { alias: copy, reason });
}
