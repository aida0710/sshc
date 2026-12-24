import type { Translate } from "../i18n/context";
import { meetsMasterPasswordMinimum } from "./masterPasswordLength";

// newMasterPasswordProblems は、新しいマスターパスワードの欄と確認の欄の下に出す、受け取れない理由を返す。
//
// 1つ目の欄を打っている途中で「短い」と言わないよう、確認の欄に何か入るまでは何も返さない。minimum は
// PasswordVaultStatus.minPassphraseLength で、分からないあいだは長さのことを言わない。
export function newMasterPasswordProblems(t: Translate, { password, confirmation, minimum }: {
  password: string;
  confirmation: string;
  minimum: number | undefined;
}): { password?: string; confirmation?: string } {
  if (confirmation === "") return {};
  return {
    ...(minimum === undefined || meetsMasterPasswordMinimum(password, minimum) ? {} : { password: t("lock.tooShort", { count: minimum }) }),
    ...(confirmation === password ? {} : { confirmation: t("lock.confirmMismatch") }),
  };
}
