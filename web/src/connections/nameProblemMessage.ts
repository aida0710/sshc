import type { Translate } from "../i18n/context";
import { maxAliasLength, maxGroupSegmentBytes } from "../rules/generated";
import { aliasProblem, groupSegmentProblem } from "../rules/rules";

const nameRules = {
  connection: { problemOf: aliasProblem, maxLength: maxAliasLength, requiredKey: "conn.createAliasRequired" },
  // グループの名前は、親を除いた1段だけを見る。
  group: { problemOf: groupSegmentProblem, maxLength: maxGroupSegmentBytes, requiredKey: "groupDialog.nameRequired" },
} as const;

// nameProblemMessage は、接続名かグループの名前を使用できない理由を、画面に出す文で返す（使用できれば ""）。
export function nameProblemMessage(t: Translate, kind: keyof typeof nameRules, name: string): string {
  const { problemOf, maxLength, requiredKey } = nameRules[kind];
  switch (problemOf(name)) {
    case null: return "";
    case "empty": return t(requiredKey);
    case "characters": return t("nameProblem.characters");
    case "tooLong": return t("nameProblem.tooLong", { count: maxLength });
    case "reserved": return t("nameProblem.reserved", { name });
  }
}
