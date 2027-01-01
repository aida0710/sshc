import { failureCode } from "../api/client";
import { codeText, type CodeMessages } from "../i18n/codeText";
import type { Translate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";

// credentialFailureMessages は、認証情報の操作を断られた理由の code（sshcエンジンの internal/httpserver/vault.go の
// credentialProblem）の文である。
const credentialFailureMessages: CodeMessages = {
  credential_already_exists: "secrets.nameExists",
  credential_in_use: "secrets.inUse",
  invalid_totp: "secrets.totpInvalid",
  unknown_credential: "secrets.notFound",
};

// credentialFailure は、認証情報の操作が失敗した理由の文である。理由が分からなければ、何が失敗したか（fallback）を返す。
export function credentialFailure(t: Translate, failure: unknown, fallback: MessageKey): string {
  return codeText(t, failureCode(failure), { messages: credentialFailureMessages, fallback });
}
