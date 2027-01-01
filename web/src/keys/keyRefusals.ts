import { ApiError, failureCode } from "../api/client";
import { codeText, type CodeMessages } from "../i18n/codeText";
import type { Translate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { maxKeyFileNameBytes } from "../rules/generated";
import { saveProblemMessage } from "../ui/saveProblemMessage";

// keyRefusalMessages は、どの鍵の操作でも起きる拒否の code（sshcエンジンの internal/httpserver/keys.go の keyProblem と、
// vault.go の credentialProblem）の文である。操作によって意味の変わる code は、下の操作ごとの表に書く。保存先を
// 使用できないこと（workspace_busy など）は共通の通知が伝えるので、ここには書かない。
const keyRefusalMessages: CodeMessages = {
  config_conflict: "keys.changedElsewhere",
  config_graph_error: "preview.graphError",
  external_change: "keys.changedElsewhere",
  group_not_declared: "refusal.group_not_declared",
  not_a_private_key: "keys.notPrivateKey",
  not_found: "refusal.not_found",
  path_not_editable: "refusal.path_not_editable",
  unknown_credential: "keys.storedPassphraseGone",
  vault_locked: "refusal.vault_locked",
};

export const relocationRefusalMessages: CodeMessages = {
  // グループは一覧から選ぶので、使用できないのは入力した名前である。
  invalid_request: "keys.fileNameInvalid",
  location_unchanged: "keys.relocateUnchanged",
  name_conflict: "keys.fileNameTaken",
  relocate_not_supported: "keys.relocateNotSupported",
};

// groupMoveRefusalMessages は、鍵をまとめてグループへ移動する操作の拒否の文である。名前は入力しないので、名前に
// ついての文（relocationRefusalMessages の invalid_request と name_conflict）は使わない。
export const groupMoveRefusalMessages: CodeMessages = {
  relocate_not_supported: "keys.relocateNotSupported",
};

export const trashRefusalMessages: CodeMessages = {
  name_conflict: "keys.trashNameConflict",
};

// agentAdditionRefusalMessages は、ssh-agentへの追加を断られた理由の文を返す。パスフレーズを入力しなければ、
// sshcエンジンは保存済みのものを使うので、違っていたのは保存済みのものである。
export function agentAdditionRefusalMessages({ typedPassphrase }: { typedPassphrase: boolean }): CodeMessages {
  return {
    agent_rejected: "keys.agentRejected",
    agent_unavailable: "keys.agentUnavailable",
    passphrase_required: "keys.encryptedKeyPassphraseMissing",
    wrong_passphrase: typedPassphrase ? "keys.wrongPassphrase" : "keys.storedPassphraseWrong",
  };
}

export const agentRemovalRefusalMessages: CodeMessages = {
  agent_unavailable: "keys.agentRemoveUnavailable",
  public_key_missing: "keys.agentRemovePublicKeyMissing",
};

export const storedPassphraseRefusalMessages: CodeMessages = {
  // 空の名前と値はボタンを押せないので、断られるのは長すぎる名前である。
  invalid_request: "keys.storedPassphraseNameInvalid",
};

// keyRefusalText は、鍵の操作が失敗した理由を画面に出す文で返す。理由が分からなければ、何に失敗したかだけを言う
// failedMessage の文にする。
export function keyRefusalText(
  t: Translate,
  error: unknown,
  { failedMessage, reasons = {} }: { failedMessage: MessageKey; reasons?: CodeMessages | undefined },
): string {
  // 構文エラーの文には、直す行の位置が要る。
  if (error instanceof ApiError && error.code === "config_syntax_error" && error.problem !== null) {
    return saveProblemMessage(error.problem, t);
  }
  // count を入れるのは、鍵のファイル名を使用できない文（keys.fileNameInvalid）だけである。
  const translate = (key: MessageKey) => t(key, { count: maxKeyFileNameBytes });
  return codeText(translate, failureCode(error), { messages: { ...keyRefusalMessages, ...reasons }, fallback: failedMessage });
}
