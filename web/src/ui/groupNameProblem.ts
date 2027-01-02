import type { Translate } from "../i18n/context";
import { isNameTaken } from "../rules/duplicateNames";
import { maxGroupSegments } from "../rules/generated";
import { isValidGroupName } from "../rules/rules";
import { nameProblemMessage } from "./nameProblemMessage";

export function joinGroup(parent: string, segment: string): string {
  return parent === "" ? segment : `${parent}/${segment}`;
}

// groupNameProblem は、name（親のグループを含む名前）をグループに使用できない理由を、画面に出す文で返す（使用できれば ""）。
// current は名前を変えるグループの今の名前で、そのままなら重複に数えない。新しいグループなら null。
export function groupNameProblem(
  t: Translate,
  { name, current, groupNames }: { name: string; current: string | null; groupNames: readonly string[] },
): string {
  for (const segment of name.split("/")) {
    const segmentProblem = nameProblemMessage(t, "group", segment);
    if (segmentProblem !== "") return segmentProblem;
  }
  // どの段の名前も使用できるので、残る理由は階層の深さだけである。
  if (!isValidGroupName(name)) return t("groupDialog.tooDeep", { count: maxGroupSegments });
  return name !== current && isNameTaken(name, groupNames) ? t("groupDialog.nameTaken") : "";
}

// groupFieldProblem は、グループの名前の欄に入れた値の問題を、画面に出す文で返す（無ければ ""）。
// 欄には親を除いた最後の1段だけを入れてもらう。階層は「中にグループを作成」とドラッグで決める。
export function groupFieldProblem(
  t: Translate,
  { parent, value, current, groupNames }: { parent: string; value: string; current: string | null; groupNames: readonly string[] },
): string {
  if (value.includes("/")) return t("groupDialog.noSlash");
  return groupNameProblem(t, { name: joinGroup(parent, value), current, groupNames });
}
