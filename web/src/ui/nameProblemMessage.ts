import type { Translate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { maxAliasLength, maxGroupSegmentBytes, maxKeyFileNameBytes, maxSnippetNameBytes, maxWorkspaceNameCharacters } from "../rules/generated";
import { aliasProblem, groupSegmentProblem, keyFileNameProblem, snippetNameProblem, workspaceNameProblem, type KeyFileNameProblem } from "../rules/rules";
import { characterCountsWithin } from "./characterCounts";

type NameRule = {
  problemOf: (name: string) => KeyFileNameProblem | null;
  requiredKey: MessageKey;
  tooLong: (t: Translate) => string;
};

const nameRules = {
  // 接続名、グループ、鍵のファイルの名前は英数字だけなので、バイト数の上限がそのまま文字数の上限になる。
  connection: { problemOf: aliasProblem, requiredKey: "conn.createAliasRequired", tooLong: (t) => t("nameProblem.tooLong", { count: maxAliasLength }) },
  // グループの名前は、親を除いた1段だけを見る。
  group: { problemOf: groupSegmentProblem, requiredKey: "nameProblem.empty", tooLong: (t) => t("nameProblem.tooLong", { count: maxGroupSegmentBytes }) },
  keyFile: { problemOf: keyFileNameProblem, requiredKey: "keys.fileNameMissing", tooLong: (t) => t("nameProblem.tooLong", { count: maxKeyFileNameBytes }) },
  workspace: { problemOf: workspaceNameProblem, requiredKey: "nameProblem.empty", tooLong: (t) => t("nameProblem.tooLong", { count: maxWorkspaceNameCharacters }) },
  // スニペットの名前は日本語でも付けられ、上限はバイトの数なので、入力できる文字数が文字の種類で変わる。
  snippet: {
    problemOf: snippetNameProblem,
    requiredKey: "nameProblem.empty",
    tooLong: (t) => t("nameProblem.tooLongInBytes", characterCountsWithin(maxSnippetNameBytes)),
  },
} as const satisfies Record<string, NameRule>;

// reservedKeys は、sshc か OpenSSH が使う名前を断る文のうち、グループのもの（nameProblem.reserved）と違うものである。
const reservedKeys: Partial<Record<keyof typeof nameRules, MessageKey>> = {
  connection: "nameProblem.reservedConnection",
  keyFile: "nameProblem.reservedKeyFile",
};

// nameProblemMessage は、名前を使用できない理由を、画面に出す文で返す（使用できれば ""）。
export function nameProblemMessage(t: Translate, kind: keyof typeof nameRules, name: string): string {
  const { problemOf, requiredKey, tooLong } = nameRules[kind];
  switch (problemOf(name)) {
    case null: return "";
    case "empty": return t(requiredKey);
    case "characters": return t("nameProblem.characters");
    case "bidirectionalControl": return t("nameProblem.bidirectionalControl");
    case "tooLong": return tooLong(t);
    case "reserved": return t(reservedKeys[kind] ?? "nameProblem.reserved", { name });
    case "publicKeyExtension": return t("nameProblem.publicKeyExtension");
  }
}
