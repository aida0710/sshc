import { useEngineApis } from "../shell/engineApis";
import { useId, useState } from "react";
import type { GeneratedPrivateKeyHandoff, GeneratedPublicKeyHandoff } from "./workflow";
import { type KeyVariant, type KeysApi } from "./api";
import { failureCode } from "../api/client";
import { codeText } from "../i18n/codeText";
import { useTranslate } from "../i18n/context";
import { CopyButton } from "../ui/CopyButton";
import { CheckboxField, control } from "../ui/form";
import { PasswordInput } from "../ui/PasswordField";
import { ActionArea } from "../ui/ActionArea";
import { FieldProblems } from "../ui/FieldProblems";
import { FieldRow } from "../ui/FieldRow";
import { PageSection } from "../ui/page";
import { Button, Notice } from "../ui/surface";
import { useAsyncOperation } from "../ui/useAsyncOperation";
import { useGenerationForm } from "./forms";
import {
  keyCreationFailureMessages,
  refusedKeyCreationFields,
  unsendableKeyCreationFields,
  type KeyCreationField,
  type KeyCreationProblems,
} from "./keyCreationProblems";
import { describeKeyVariant } from "./labels";
import { usePendingResult } from "../ui/usePendingResult";
import { literalTextEntry } from "../ui/softKeyboard";

// variantValue は、選択肢の値。同じアルゴリズムがビット数ごとに並ぶので、アルゴリズムだけでは1つに決まらない。
function variantValue(variant: KeyVariant): string {
  return `${variant.algorithm}-${variant.bits}`;
}

// Creating a key: in the engine for software algorithms, or as a terminal
// command to run by hand for hardware-backed ones. A generated key is offered
// to the connection form and to the server installer right away.
export function KeyGenerationSection({
  api: apiOverride, variants, groups, onGenerated, onAssignGeneratedKey, onInstallGeneratedKey, onClose,
}: {
  api?: Pick<KeysApi, "generate" | "hardwareCommand">;
  variants: KeyVariant[];
  groups: string[];
  onGenerated: () => Promise<void>;
  onAssignGeneratedKey?: ((key: GeneratedPrivateKeyHandoff) => void) | undefined;
  onInstallGeneratedKey?: ((key: GeneratedPublicKeyHandoff) => void) | undefined;
  // onClose puts the form away; it stays open after a key is made, to offer the next steps.
  onClose: () => void;
}) {
  const engineApis = useEngineApis();
  const api = apiOverride ?? engineApis.keys;
  const t = useTranslate();
  const {
    chosenVariant, setChosenVariant, fileName, setFileName, comment, setComment,
    passphrase, setPassphrase, unencrypted, setUnencrypted, createGroup, setCreateGroup,
  } = useGenerationForm();
  const [terminalCommand, setTerminalCommand] = useState<string[] | null>(null);
  const [generated, setGenerated] = useState<{
    private: GeneratedPrivateKeyHandoff;
    public: GeneratedPublicKeyHandoff;
  } | null>(null);
  // 選ぶまでは、sshcエンジンが先頭に並べる種類（Ed25519）にする。
  const selected = variants.find((variant) => variantValue(variant) === chosenVariant) ?? variants[0];
  const inProcess = selected === undefined || selected.inProcess;
  // 失敗は、押したボタンのすぐ上に出す。ページの上端に出すと、長いフォームでは画面の外になる。
  const creation = useAsyncOperation();
  const [problems, setProblems] = useState<KeyCreationProblems>({});
  const problemsId = useId();
  const problemOf = (field: KeyCreationField, label: string) => ({
    id: `${problemsId}-${field}`,
    field: label,
    text: problems[field] === undefined ? "" : t(problems[field]),
  });
  const describedProblem = (field: KeyCreationField) => ({
    "aria-invalid": problems[field] !== undefined,
    "aria-describedby": problems[field] === undefined ? undefined : `${problemsId}-${field}`,
  });

  // clearProblem は、直し始めた欄の問題を下げる。
  function clearProblem(field: KeyCreationField) {
    setProblems((current) => ({ ...current, [field]: undefined }));
  }

  function describeFailure(error: unknown): string {
    const refused = refusedKeyCreationFields(error, { hardware: !inProcess });
    if (refused === null) return codeText(t, failureCode(error), { messages: keyCreationFailureMessages, fallback: "keys.createFailed" });
    setProblems(refused);
    return "";
  }

  async function submitGeneration() {
    if (selected === undefined) return;
    setTerminalCommand(null);
    setGenerated(null);
    creation.clearError();
    const unsendable = unsendableKeyCreationFields({
      fileName,
      comment,
      choosesPassphrase: !selected.inProcess || unencrypted || passphrase !== "",
      hardware: !selected.inProcess,
    });
    setProblems(unsendable);
    if (Object.keys(unsendable).length > 0) return;
    const created = await creation.run(async () => {
      if (!selected.inProcess) {
        const response = await api.hardwareCommand({
          algorithm: selected.algorithm,
          fileName,
          group: createGroup,
          comment,
        });
        setTerminalCommand(response.command);
        return;
      }
      const response = await api.generate({
        algorithm: selected.algorithm,
        bits: selected.bits,
        fileName,
        group: createGroup,
        comment,
        passphrase,
        unencrypted,
      });
      setGenerated({
        private: {
          privateKeyId: response.id,
          privateRelativePath: response.relativePath,
        },
        public: { publicRelativePath: response.publicRelativePath },
      });
      setPassphrase("");
      setFileName("");
      await onGenerated();
    }, { describe: describeFailure });
    if (!created) setPassphrase("");
  }
  const submission = usePendingResult();

  return (
    <>
      <PageSection heading={t("keys.createHeading")} headingId="create-key-heading">
      <form
        aria-labelledby="create-key-heading"
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (!submission.pending) submission.watch(submitGeneration());
        }}
      >
        <div>
          <FieldRow label={t("keys.algorithm")}>
            <select
              className={`${control} min-h-10 sm:min-h-0`}
              value={selected === undefined ? "" : variantValue(selected)}
              onChange={(event) => {
                setChosenVariant(event.target.value);
                clearProblem("passphrase");
              }}
            >
              {variants.map((variant) => (
                <option key={variantValue(variant)} value={variantValue(variant)}>{describeKeyVariant(variant)}</option>
              ))}
            </select>
          </FieldRow>
          <FieldRow label={t("keys.createGroup")}>
            <select
              className={`${control} min-h-10 sm:min-h-0`}
              value={createGroup}
              onChange={(event) => setCreateGroup(event.target.value)}
            >
              <option value="">{t("keys.groupNone")}</option>
              {groups.map((group) => (
                <option key={group} value={group}>
                  {group}
                </option>
              ))}
            </select>
          </FieldRow>
          <FieldRow label={t("keys.fileName")}>
            <input {...literalTextEntry}
              className={`${control} min-h-10 sm:min-h-0`}
              value={fileName}
              onChange={(event) => {
                setFileName(event.target.value);
                clearProblem("fileName");
              }}
              {...describedProblem("fileName")}
            />
          </FieldRow>
          <FieldRow label={t("keys.comment")}>
            <input {...literalTextEntry}
              className={`${control} min-h-10 sm:min-h-0`}
              value={comment}
              onChange={(event) => {
                setComment(event.target.value);
                clearProblem("comment");
              }}
              {...describedProblem("comment")}
            />
          </FieldRow>
          {inProcess && (
            <FieldRow label={t("keys.passphrase")} interactiveChildren>
              <PasswordInput
                label={t("keys.passphrase")}
                className={`${control} min-h-10 sm:min-h-0`}
                value={passphrase}
                onChange={(typed) => {
                  setPassphrase(typed);
                  clearProblem("passphrase");
                }}
                disabled={unencrypted}
                {...describedProblem("passphrase")}
              />
            </FieldRow>
          )}
        </div>
        {inProcess && (
          <CheckboxField
            label={t("keys.createUnencrypted")}
            checked={unencrypted}
            onChange={(checked) => {
              setUnencrypted(checked);
              setPassphrase("");
              clearProblem("passphrase");
            }}
          />
        )}
        <div aria-live="polite" className="contents">
          <FieldProblems
            problems={[
              problemOf("fileName", t("keys.fileName")),
              problemOf("comment", t("keys.comment")),
              problemOf("passphrase", t("keys.passphrase")),
            ]}
          />
        </div>
        {creation.error === "" ? null : <Notice tone="danger">{creation.error}</Notice>}
        <ActionArea>
          <Button disabled={submission.pending} onClick={onClose}>{t("keys.close")}</Button>
          <Button kind="primary" type="submit" busy={submission.pending} busyLabel={t(inProcess ? "busy.creating" : "busy.loading")}>
            {inProcess ? t("keys.createSubmit") : t("keys.showTerminalCommand")}
          </Button>
        </ActionArea>
      </form>
      </PageSection>

      {generated === null ? null : (
        <div aria-live="polite">
        <PageSection heading={t("keys.generatedHeading")} hint={t("keys.generatedNext", { path: generated.private.privateRelativePath })}>
          <div className="flex flex-wrap gap-2">
            <Button
              kind="primary"
              onClick={() => onAssignGeneratedKey?.(generated.private)}
            >
              {t("keys.assignGenerated")}
            </Button>
            <Button onClick={() => onInstallGeneratedKey?.(generated.public)}>
              {t("keys.installGenerated")}
            </Button>
          </div>
        </PageSection>
        </div>
      )}

      {terminalCommand !== null && (
        <div>
          <p className="text-sm text-ink-muted">{t("keys.hardwareNote")}</p>
          <pre
            aria-label={t("copy.terminalCommand")}
            className="overflow-x-auto rounded-md bg-canvas p-4 text-xs"
          >
            {terminalCommand.join(" ")}
          </pre>
          <div className="mt-2">
            <CopyButton
              value={terminalCommand.join(" ")}
              labelKey="copy.terminalCommand"
            />
          </div>
        </div>
      )}
    </>
  );
}
