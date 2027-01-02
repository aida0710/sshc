import type { ReactNode } from "react";
import { useTranslate } from "../i18n/context";
import { DraftSaveBar } from "../ui/DraftSaveBar";
import { FieldRow } from "../ui/FieldRow";
import { control } from "../ui/form";
import { PageSection } from "../ui/page";
import { Button, Segmented } from "../ui/surface";
import type { SnippetDraft, SnippetVariable } from "./api";
import { fieldsAreValid, maxWaitSeconds, snippetDraftProblems } from "./snippetDraftProblems";
import { editsSteps, newStep } from "./snippetKind";
import { snippetVariableTypeLabelKey } from "./snippetLabels";
import { SnippetStepsEditor } from "./SnippetStepsEditor";
import { SnippetVariableValue } from "./SnippetVariableValue";
import { withSnippetInput } from "./snippetInputs";
import { CodeField } from "../editor/CodeField";

const variableTypes = ["string", "integer", "boolean", "secret"] as const;

// defaultWaitSeconds is how long a step waits when the snippet says nothing (internal/snippets DefaultWaitSeconds).
const defaultWaitSeconds = 10;

type SnippetKind = "command" | "steps";

const trailingEmptyLines = /(\r?\n)+$/;

// asKind は、下書きをもう一方の種類に替え、書いた内容を引き継ぐ。コマンドの1行が1つの手順になる。手順の欄は1行なので、
// 改行を含む文字列を入れると、編集したときに行がつながる。途中の空の行は、ヒアドキュメントなどの内容なので残す。
function asKind(draft: SnippetDraft, kind: SnippetKind): SnippetDraft {
  if (kind === "steps") {
    const { waitSeconds: _waitSeconds, ...rest } = draft;
    const lines = draft.command.replace(trailingEmptyLines, "").split(/\r?\n/);
    return { ...rest, command: "", steps: lines.map((line) => newStep(line)) };
  }
  const { steps = [], waitSeconds: _waitSeconds, ...rest } = draft;
  return { ...rest, command: steps.map((step) => step.send).join("\n").replace(trailingEmptyLines, "") };
}

// shownError は、欄の下に出す誤りである。誤りの無い欄には、行（FieldRow）に何も渡さない。
function shownError(message: string): string | undefined {
  return message === "" ? undefined : message;
}

// SnippetEditor は、開いているスニペットの名前・説明・コマンド（または手順）と、そこに書いた変数を編集する節である。
// 変数の行では型と、確認・実行・自動実行に渡す値を入れる。
export function SnippetEditor({
  heading,
  savedName,
  draft,
  variables,
  inputs,
  inputErrors,
  changed,
  saveFailure,
  deleteFailure,
  deletable,
  saving,
  deleting,
  busy,
  onDraftChange,
  onVariableChange,
  onInputsChange,
  onDiscard,
  onSave,
  onDelete,
}: {
  heading: string;
  // savedName は、保存済みの名前。新しいスニペットなら undefined。
  savedName: string | undefined;
  draft: SnippetDraft;
  // variables は、コマンドに書いた変数の定義（variablesFor で今のコマンドに合わせたもの）である。
  variables: SnippetVariable[];
  inputs: Record<string, string>;
  // inputErrors は、値の誤りを、変数の名前ごとに持つ（useSnippetInputCheck）。
  inputErrors: ReadonlyMap<string, string>;
  // changed は、保存した内容から変えたか。変えたあいだ、保存の帯を出す。saveFailure は、保存できなかった理由。
  changed: boolean;
  saveFailure: string;
  // deleteFailure は、削除できなかった理由の知らせで、［削除］の下に出す。
  deleteFailure: ReactNode;
  // deletable は、保存済みのスニペットを開いているかである。新しいスニペットには削除が無い。
  deletable: boolean;
  saving: boolean;
  deleting: boolean;
  // busy は、このページのどれかの操作を待っている間である。終わるまでボタンを止める。
  busy: boolean;
  onDraftChange: (next: SnippetDraft) => void;
  onVariableChange: (name: string, update: Partial<SnippetVariable>) => void;
  onInputsChange: (inputs: Record<string, string>) => void;
  onDiscard: () => void;
  onSave: () => void;
  onDelete: () => void;
}) {
  const t = useTranslate();
  const steps = editsSteps(draft);
  const problems = snippetDraftProblems(t, draft, savedName);
  const fieldsValid = fieldsAreValid(problems);
  return (
    <PageSection heading={heading}>
      {/* The rows sit in their own block, so the first one has no line above it under the heading. */}
      <div>
        <FieldRow label={t("snippets.name")} error={shownError(problems.name)}>
          <input value={draft.name} onChange={(event) => onDraftChange({ ...draft, name: event.target.value })} className={control} />
        </FieldRow>
        <FieldRow label={t("snippets.description")} error={shownError(problems.description)}>
          <input value={draft.description} onChange={(event) => onDraftChange({ ...draft, description: event.target.value })} className={control} />
        </FieldRow>
        <FieldRow label={t("snippets.kind")} hint={steps ? t("snippets.kindStepsHint") : undefined} interactiveChildren>
          <Segmented
            label={t("snippets.kind")}
            value={steps ? "steps" : "command"}
            options={[
              { value: "command", label: t("snippets.kindCommand") },
              { value: "steps", label: t("snippets.kindSteps") },
            ]}
            onChange={(kind) => {
              if (kind !== (steps ? "steps" : "command")) onDraftChange(asKind(draft, kind));
            }}
          />
        </FieldRow>
        {steps ? (
          <>
            <FieldRow label={t("snippets.steps")} hint={t("snippets.stepsVariableHint")} error={problems.steps?.message} interactiveChildren>
              <SnippetStepsEditor steps={draft.steps ?? []} problem={problems.steps} onChange={(next) => onDraftChange({ ...draft, steps: next })} />
            </FieldRow>
            <FieldRow
              label={t("snippets.waitSeconds")}
              hint={t("snippets.waitSecondsHint")}
              error={shownError(problems.waitSeconds)}
            >
              <span className="flex items-center gap-2">
                {/* An empty field is 0, which the engine takes for the default, shown as the placeholder. */}
                <span className="w-24 shrink-0">
                  <input
                    type="number"
                    min={1}
                    max={maxWaitSeconds}
                    step={1}
                    aria-label={t("snippets.waitSeconds")}
                    placeholder={String(defaultWaitSeconds)}
                    value={draft.waitSeconds === 0 ? "" : (draft.waitSeconds ?? defaultWaitSeconds)}
                    onChange={(event) => onDraftChange({ ...draft, waitSeconds: event.target.value === "" ? 0 : Number(event.target.value) })}
                    className={control}
                  />
                </span>
                <span className="text-sm text-ink-muted">{t("snippets.waitSecondsUnit")}</span>
              </span>
            </FieldRow>
          </>
        ) : (
          <FieldRow label={t("snippets.command")} hint={t("snippets.variableHint")} error={shownError(problems.command)} interactiveChildren>
            <CodeField
              label={t("snippets.command")}
              language="shell"
              value={draft.command}
              minLines={3}
              maxLines={12}
              onChange={(command) => onDraftChange({ ...draft, command })}
            />
          </FieldRow>
        )}
        {variables.map((variable) => (
          <FieldRow key={variable.name} label={<code className="font-mono text-xs">{`{{${variable.name}}}`}</code>} interactiveChildren>
            {/* The type and the value share a line while the value keeps 13rem; past that each takes a line of
                its own and the whole width. The value grows far faster, so on a shared line the type stays 9rem. */}
            <div className="flex min-w-0 flex-wrap gap-2">
              <select
                aria-label={`${variable.name} · ${t("snippets.variableType")}`}
                value={variable.type}
                onChange={(event) => onVariableChange(variable.name, { type: event.target.value as SnippetVariable["type"] })}
                className={`${control} min-w-0 flex-[1_1_9rem]`}
              >
                {variableTypes.map((type) => (
                  <option key={type} value={type}>{t(snippetVariableTypeLabelKey(type))}</option>
                ))}
              </select>
              <div data-snippet-input className="flex min-w-0 flex-[999_1_13rem] flex-col">
                <SnippetVariableValue
                  variable={variable}
                  value={inputs[variable.name] ?? ""}
                  label={`${variable.name} · ${t("snippets.value")}`}
                  error={inputErrors.get(variable.name) ?? ""}
                  className={control}
                  onChange={(value) => onInputsChange(withSnippetInput(inputs, variable.name, value))}
                />
              </div>
            </div>
          </FieldRow>
        ))}
      </div>
      {deletable ? (
        <div className="pt-1">
          <Button kind="dangerText" busy={deleting} busyLabel={t("busy.deleting")} disabled={busy} onClick={onDelete}>
            {t("snippets.delete")}
          </Button>
          {deleteFailure}
        </div>
      ) : null}
      {changed ? (
        <DraftSaveBar
          saving={saving}
          saveDisabled={busy}
          inputInvalid={!fieldsValid || problems.unfilled !== ""}
          note={fieldsValid ? problems.unfilled : ""}
          discardDisabled={busy}
          failure={saveFailure}
          onDiscard={onDiscard}
          onSave={onSave}
        />
      ) : null}
    </PageSection>
  );
}
