import { failureCode } from "../api/client";
import type { MessageKey } from "../i18n/messages";

export type PassphraseChangeField = "currentPassphrase" | "newPassphrase";

// PassphraseChangeProblems は、パスフレーズを変更するフォームの、欄ごとの問題の文。直すところの無い欄は入れない。
export type PassphraseChangeProblems = Partial<Record<PassphraseChangeField, MessageKey>>;

type PassphraseChangeInput = {
  // encrypted は、鍵が今パスフレーズで暗号化されているか。
  encrypted: boolean;
  currentPassphrase: string;
  newPassphrase: string;
  removePassphrase: boolean;
};

// unsendablePassphraseFields は、送る前に分かる欄の問題を返す。
export function unsendablePassphraseFields(
  { encrypted, currentPassphrase, newPassphrase, removePassphrase }: PassphraseChangeInput,
): PassphraseChangeProblems {
  return {
    ...(encrypted && currentPassphrase === "" ? { currentPassphrase: "keys.encryptedKeyPassphraseMissing" } : {}),
    ...(newPassphrase === "" && !removePassphrase ? { newPassphrase: "keys.newPassphraseMissing" } : {}),
  };
}

// refusedPassphraseFields は、sshcエンジンが断った理由が欄にあれば、その欄の問題を返す。欄に無ければ null。
export function refusedPassphraseFields(
  error: unknown,
  { encrypted, currentPassphrase }: PassphraseChangeInput,
): PassphraseChangeProblems | null {
  switch (failureCode(error)) {
    case "wrong_passphrase":
      return { currentPassphrase: "keys.wrongPassphrase" };
    // 新しいパスフレーズが空のときは送らないので、足りないのは現在のものである。
    case "passphrase_required":
      return { currentPassphrase: "keys.encryptedKeyPassphraseMissing" };
    // 暗号化されていない鍵は、パスフレーズを付けて開こうとすると、秘密鍵として読めない。
    case "not_a_private_key":
      return !encrypted && currentPassphrase !== "" ? { currentPassphrase: "keys.currentPassphraseNotNeeded" } : null;
    default:
      return null;
  }
}
