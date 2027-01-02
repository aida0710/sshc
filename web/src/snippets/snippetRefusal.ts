import { ApiError } from "../api/client";
import type { Translate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { characterCountsWithin } from "../ui/characterCounts";

// SnippetRefusal は、スニペットか変数の値を受け取れない理由である。reason は internal/snippets の RefusalReason の語で、
// 画面が送る前に見つけた理由も同じ語で表す。
export type SnippetRefusal = {
  reason: string;
  variable?: string;
  limit?: number;
  // startupAlias は、保存済みの自動実行の値が理由のときの、割り当てた接続先である。
  startupAlias?: string;
};

// inputFieldPrefix は、エンジンが変数を示す field の頭である（internal/snippets の InputFieldPrefix）。
const inputFieldPrefix = "inputs.";

// reasonKeys の語に文が無いと、Go の TestEveryRefusalReasonHasWordingOnTheScreen が見つける。
const reasonKeys: Record<string, MessageKey> = {
  description_too_long: "snippets.refusal.descriptionTooLong",
  command_too_long: "snippets.refusal.commandTooLong",
  placeholder_malformed: "snippets.refusal.placeholderMalformed",
  too_many_variables: "snippets.refusal.tooManyVariables",
  expansion_too_long: "snippets.refusal.expansionTooLong",
  variable_unknown: "snippets.refusal.variableUnknown",
  variable_missing: "snippets.refusal.variableMissing",
  variable_too_long: "snippets.refusal.variableTooLong",
  variable_not_integer: "snippets.refusal.variableNotInteger",
  variable_out_of_range: "snippets.refusal.variableOutOfRange",
  variable_not_boolean: "snippets.refusal.variableNotBoolean",
  name_bidirectional_control: "nameProblem.bidirectionalControl",
};

// snippetRefusalMessage は、受け取れない理由を、画面に出す文にする。知らない理由なら "" を返す。
export function snippetRefusalMessage(t: Translate, { reason, variable = "", limit = 0, startupAlias = "" }: SnippetRefusal): string {
  if (startupAlias !== "" && variable !== "") return t("snippets.refusal.startupInput", { alias: startupAlias, variable });
  const key = Object.hasOwn(reasonKeys, reason) ? reasonKeys[reason] : undefined;
  return key === undefined ? "" : t(key, { variable, limit, ...characterCountsWithin(limit) });
}

// describeSnippetRefusal は、エンジンが応答に入れた、どこがなぜ使用できないかの文である。応答に無ければ "" を返す。
export function describeSnippetRefusal(t: Translate, error: unknown): string {
  const problem = error instanceof ApiError ? error.problem : null;
  const reason = problem?.reason;
  if (problem === null || reason === undefined) return "";
  const { field = "", limit, detail } = problem;
  return snippetRefusalMessage(t, {
    reason,
    ...(field.startsWith(inputFieldPrefix) ? { variable: field.slice(inputFieldPrefix.length) } : {}),
    ...(limit === undefined ? {} : { limit }),
    ...(detail === undefined ? {} : { startupAlias: detail }),
  });
}
