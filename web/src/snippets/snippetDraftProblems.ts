import type { Translate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { maxSnippetCommandBytes, maxSnippetDescriptionBytes, maxSnippetSteps, maxSnippetStepSendBytes, maxSnippetStepWaitBytes, maxSnippetVariables } from "../rules/generated";
import { byteLength } from "../rules/rules";
import { characterCountsWithin } from "../ui/characterCounts";
import { changedNameProblemMessage } from "../ui/nameProblemMessage";
import type { SnippetDraft, SnippetStep } from "./api";
import { editsSteps, templateText } from "./snippetKind";
import { snippetRefusalMessage } from "./snippetRefusal";
import { hasMalformedPlaceholder, placeholders } from "./snippetVariables";

// maxWaitSeconds は、1つの手順が待機できる秒数の上限である（internal/snippets の MaxWaitSeconds）。
export const maxWaitSeconds = 300;

// StepsProblem は、手順を保存できない理由である。field は、理由が1つの欄にあるときの、その欄である。
export type StepsProblem = { message: string; field?: { index: number; name: "wait" | "send" } };

// SnippetDraftProblems は、編集中のスニペットを保存できない理由を、欄ごとの文で持つ。理由の無い欄は "" である。
type SnippetDraftProblems = {
  name: string;
  description: string;
  command: string;
  steps: StepsProblem | null;
  waitSeconds: string;
  // unfilled は、まだ入力していないために保存できない欄を、保存の帯で伝える文である。空の欄の下には誤りを出さない。
  unfilled: string;
};

// snippetDraftProblems は、draft を保存できない理由を返す。savedName は保存済みの名前で、新しいスニペットなら undefined。
export function snippetDraftProblems(t: Translate, draft: SnippetDraft, savedName: string | undefined): SnippetDraftProblems {
  const steps = editsSteps(draft);
  const unfilled = unfilledKey(draft);
  return {
    name: draft.name === "" ? "" : changedNameProblemMessage(t, "snippet", { name: draft.name.trim(), savedName }),
    description: byteLength(draft.description) > maxSnippetDescriptionBytes
      ? snippetRefusalMessage(t, { reason: "description_too_long", limit: maxSnippetDescriptionBytes })
      : "",
    command: steps ? "" : commandProblemMessage(t, draft.command),
    steps: steps ? stepsProblem(t, draft) : null,
    waitSeconds: !steps || validWaitSeconds(draft.waitSeconds) ? "" : t("snippets.waitSecondsRange", { max: maxWaitSeconds }),
    unfilled: unfilled === null ? "" : t(unfilled),
  };
}

// fieldsAreValid は、入力した欄に誤りが無いかを返す。まだ入力していない欄は数えない。
export function fieldsAreValid({ name, description, command, steps, waitSeconds }: SnippetDraftProblems): boolean {
  return [name, description, command, waitSeconds].every((message) => message === "") && steps === null;
}

// commandProblemMessage は、コマンドを保存できない理由の文である（空か、保存できれば ""）。
export function commandProblemMessage(t: Translate, command: string): string {
  if (byteLength(command) > maxSnippetCommandBytes) return snippetRefusalMessage(t, { reason: "command_too_long", limit: maxSnippetCommandBytes });
  if (hasMalformedPlaceholder(command)) return snippetRefusalMessage(t, { reason: "placeholder_malformed" });
  return variableCountMessage(t, command);
}

function variableCountMessage(t: Translate, template: string): string {
  return placeholders(template).length > maxSnippetVariables ? snippetRefusalMessage(t, { reason: "too_many_variables", limit: maxSnippetVariables }) : "";
}

function unfilledKey(draft: SnippetDraft): MessageKey | null {
  if (draft.name === "") return "snippets.needsName";
  if (editsSteps(draft)) return draft.steps?.length === 0 ? "snippets.needsStep" : null;
  return draft.command === "" ? "snippets.needsCommand" : null;
}

// validWaitSeconds は、待機する秒数をエンジンが受け取れるかを返す。指定が無ければ既定の秒数になる。
function validWaitSeconds(seconds: number | undefined): boolean {
  return seconds === undefined || (Number.isInteger(seconds) && seconds >= 0 && seconds <= maxWaitSeconds);
}

function stepsProblem(t: Translate, draft: SnippetDraft): StepsProblem | null {
  const steps = draft.steps ?? [];
  if (steps.length > maxSnippetSteps) return { message: t("snippets.tooManySteps", { limit: maxSnippetSteps }) };
  for (const [index, step] of steps.entries()) {
    const problem = stepProblem(t, step);
    if (problem !== null) return { message: t("snippets.stepProblem", { number: index + 1, problem: problem.message }), field: { index, name: problem.name } };
  }
  const message = variableCountMessage(t, templateText(draft));
  return message === "" ? null : { message };
}

// stepProblem は、1つの手順を、エンジンが受け取れない理由を返す（internal/snippets/steps.go の validateStepShape）。
function stepProblem(t: Translate, { wait = "", send, enter }: SnippetStep): { name: "wait" | "send"; message: string } | null {
  if (byteLength(wait) > maxSnippetStepWaitBytes) return { name: "wait", message: t("snippets.stepWaitTooLong", characterCountsWithin(maxSnippetStepWaitBytes)) };
  if (/\p{Cc}/u.test(wait) || (wait !== "" && wait.trim() === "")) return { name: "wait", message: t("snippets.stepWaitUnusable") };
  if (byteLength(send) > maxSnippetStepSendBytes) return { name: "send", message: t("snippets.stepSendTooLong", characterCountsWithin(maxSnippetStepSendBytes)) };
  if (hasMalformedPlaceholder(send)) return { name: "send", message: snippetRefusalMessage(t, { reason: "placeholder_malformed" }) };
  return send === "" && !enter ? { name: "send", message: t("snippets.stepTypesNothing") } : null;
}
