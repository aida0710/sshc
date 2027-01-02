import type { ReactNode } from "react";
import { useTranslate } from "../i18n/context";
import { PageSection } from "../ui/page";
import type { Credential } from "../api/credentials";
import type { KeyItem, RelocateKeyResponse } from "./api";
import { CheckboxField, control, Field, hintText, sectionHeading } from "../ui/form";
import { ActionArea } from "../ui/ActionArea";
import { FieldRow } from "../ui/FieldRow";
import { typedNameProblemMessage } from "../ui/nameProblemMessage";
import { Button, Notice } from "../ui/surface";
import { PasswordInput } from "../ui/PasswordField";
import type {
  useAgentForm,
  usePassphraseForm,
  useRelocateForm,
  useStoredPassphraseForm,
  useStoredPhrases,
} from "./forms";
import { describeBlocker } from "../ui/blockerMessage";
import { noteLabels } from "./labels";
import { groupOfKeyPath } from "./organizer";
import { usePendingResult } from "../ui/usePendingResult";
import { selectAllOnFocus } from "../ui/selectAllOnFocus";
import { hasOnScreenKeyboard, literalTextEntry } from "../ui/softKeyboard";

function namedStoredFor(
  phrases: Credential[],
  item: KeyItem,
): Credential | undefined {
  return phrases.find((credential) =>
    credential.uses.includes(item.relativePath),
  );
}

function dedicatedStoredFor(paths: string[], item: KeyItem): boolean {
  return paths.includes(item.relativePath);
}

function hasStoredFor(
  phrases: Credential[],
  dedicatedPaths: string[],
  item: KeyItem,
): boolean {
  return (
    namedStoredFor(phrases, item) !== undefined ||
    dedicatedStoredFor(dedicatedPaths, item)
  );
}

// KeyFormFrame は、一覧の下に開く鍵の操作のフォーム（場所の変更、パスフレーズの変更、エージェントへの登録）の枠である。
// 見出しと説明、送信と［キャンセル］を並べる。送った操作が終わるまで送信のボタンを busy にし、待つ間に入力欄の
// Enter から二度目に送られても onSubmit で止める。
function KeyFormFrame({
  headingId,
  heading,
  note,
  submitLabel,
  busyLabel,
  failure,
  onSubmit,
  onCancel,
  children,
}: {
  headingId: string;
  heading: string;
  note: string;
  submitLabel: string;
  busyLabel: string;
  // failure は、送った操作が断られた理由。押したボタンのすぐ上に出す。
  failure: string;
  onSubmit: () => Promise<unknown>;
  onCancel: () => void;
  children: ReactNode;
}) {
  const t = useTranslate();
  const submission = usePendingResult();
  return (
    <form
      aria-labelledby={headingId}
      className="flex flex-col gap-3 border-t border-line pt-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!submission.pending) submission.watch(onSubmit());
      }}
    >
      <h3 id={headingId} className={sectionHeading}>{heading}</h3>
      <p className="text-sm text-ink-muted">{note}</p>
      {children}
      {failure === "" ? null : <Notice tone="danger">{failure}</Notice>}
      <ActionArea placement="inline">
        <Button onClick={onCancel}>{t("keys.cancel")}</Button>
        <Button kind="primary" type="submit" busy={submission.pending} busyLabel={busyLabel}>
          {submitLabel}
        </Button>
      </ActionArea>
    </form>
  );
}

export function RelocateForm({
  form,
  groups,
  failure,
  onSubmit,
  onCancel,
}: {
  form: ReturnType<typeof useRelocateForm>;
  groups: string[];
  failure: string;
  onSubmit: (item: KeyItem) => Promise<unknown>;
  onCancel: () => void;
}) {
  const t = useTranslate();
  const item = form.relocating;
  if (item === null) return null;
  // 宣言していないフォルダの鍵では、今のフォルダも選択肢に入れる。入れないと、欄は［グループなし］を選んでいるように
  // 見え、実際に［グループなし］を選んで移動することもできない。
  const currentGroup = groupOfKeyPath(item.relativePath);
  const groupChoices = currentGroup === "" || groups.includes(currentGroup) ? groups : [currentGroup, ...groups];
  return (
    <KeyFormFrame
      headingId="relocate-heading"
      heading={t("keys.relocateHeading", { path: item.relativePath })}
      note={t("keys.relocateNote")}
      submitLabel={t("keys.relocateSubmit")}
      busyLabel={t("busy.changing")}
      failure={failure}
      onSubmit={() => onSubmit(item)}
      onCancel={onCancel}
    >
      <div>
        <FieldRow label={t("keys.relocateNewName")} error={form.nameProblem === "" ? undefined : form.nameProblem}>
          {/* スマホでは、開いただけでキーボードが画面を覆わないよう、フォーカスしない。 */}
          <input {...literalTextEntry}
            className={control}
            autoFocus={!hasOnScreenKeyboard()}
            onFocus={selectAllOnFocus}
            value={form.newName}
            onChange={(event) => {
              form.setNewName(event.target.value);
              form.setNameProblem("");
            }}
          />
        </FieldRow>
        <FieldRow label={t("keys.relocateGroup")}>
          <select
            className={control}
            value={form.newGroup}
            onChange={(event) => form.setNewGroup(event.target.value)}
          >
            <option value="">{t("keys.groupNone")}</option>
            {groupChoices.map((group) => (
              <option key={group} value={group}>
                {group}
              </option>
            ))}
          </select>
        </FieldRow>
      </div>
    </KeyFormFrame>
  );
}

export function PassphraseForm({
  form,
  failure,
  onSubmit,
  onCancel,
}: {
  form: ReturnType<typeof usePassphraseForm>;
  failure: string;
  onSubmit: (item: KeyItem) => Promise<unknown>;
  onCancel: () => void;
}) {
  const t = useTranslate();
  const item = form.changingPassphrase;
  if (item === null) return null;
  const { currentPassphrase: currentProblem, newPassphrase: newProblem } = form.problems;
  return (
    <KeyFormFrame
      headingId="passphrase-heading"
      heading={t("keys.passphraseHeading", { path: item.relativePath })}
      note={t("keys.passphraseNote")}
      submitLabel={t("keys.savePassphrase")}
      busyLabel={t("busy.changing")}
      failure={failure}
      onSubmit={() => onSubmit(item)}
      onCancel={onCancel}
    >
      <div>
        <FieldRow
          label={t("keys.currentPassphrase")}
          error={currentProblem === undefined ? undefined : t(currentProblem)}
          interactiveChildren
        >
          <PasswordInput
            label={t("keys.currentPassphrase")}
            value={form.currentPassphrase}
            onChange={(typed) => {
              form.setCurrentPassphrase(typed);
              form.clearProblem("currentPassphrase");
            }}
          />
        </FieldRow>
        <FieldRow
          label={t("keys.newPassphrase")}
          error={newProblem === undefined ? undefined : t(newProblem)}
          interactiveChildren
        >
          <PasswordInput
            label={t("keys.newPassphrase")}
            value={form.newPassphrase}
            onChange={(typed) => {
              form.setNewPassphrase(typed);
              form.clearProblem("newPassphrase");
            }}
            disabled={form.removePassphrase}
          />
        </FieldRow>
      </div>
      <CheckboxField
        label={t("keys.removePassphrase")}
        checked={form.removePassphrase}
        onChange={(checked) => {
          form.setRemovePassphrase(checked);
          form.setNewPassphrase("");
          form.clearProblem("newPassphrase");
        }}
      />
    </KeyFormFrame>
  );
}

export function AgentForm({
  form,
  storedPhrases,
  failure,
  onSubmit,
  onCancel,
  onAssignPhrase,
}: {
  form: ReturnType<typeof useAgentForm>;
  storedPhrases: ReturnType<typeof useStoredPhrases>;
  failure: string;
  onSubmit: (item: KeyItem) => Promise<unknown>;
  onCancel: () => void;
  onAssignPhrase: (item: KeyItem) => void;
}) {
  const t = useTranslate();
  const item = form.registering;
  if (item === null) return null;
  const { phrases, dedicatedPhrasePaths, chosenPhrase, setChosenPhrase } =
    storedPhrases;
  const stored = hasStoredFor(phrases, dedicatedPhrasePaths, item);
  return (
    <KeyFormFrame
      headingId="agent-register-heading"
      heading={t("keys.registerHeading", { path: item.relativePath })}
      note={t("keys.registerNote")}
      submitLabel={t("keys.registerSubmit")}
      busyLabel={t("busy.adding")}
      failure={failure}
      onSubmit={() => onSubmit(item)}
      onCancel={onCancel}
    >
      <div>
        {item.encrypted && (
          <FieldRow
            label={t("keys.keyPassphrase")}
            interactiveChildren
            {...(!stored ? {} : { hint: t("keys.typedWins") })}
          >
            <PasswordInput
              label={t("keys.keyPassphrase")}
              value={form.agentPassphrase}
              onChange={form.setAgentPassphrase}
            />
          </FieldRow>
        )}
        <FieldRow label={t("keys.lifetime")}>
          <select
            className={control}
            value={String(form.agentLifetime)}
            onChange={(event) =>
              form.setAgentLifetime(Number(event.target.value))
            }
          >
            <option value="0">{t("keys.lifetimeForever")}</option>
            <option value="3600">{t("keys.lifetimeHour")}</option>
            <option value="14400">{t("keys.lifetimeFourHours")}</option>
            <option value="43200">{t("keys.lifetimeTwelveHours")}</option>
          </select>
        </FieldRow>
      </div>

      {item.encrypted && stored && (
        <p className={hintText}>
          {dedicatedStoredFor(dedicatedPhrasePaths, item)
            ? t("keys.usesDedicatedPassphrase")
            : t("keys.usesStoredPassphrase", {
                name: namedStoredFor(phrases, item)!.name,
              })}
        </p>
      )}
      {item.encrypted && phrases.length > 0 && (
        <div className="flex flex-wrap items-end gap-3">
          <FieldRow label={t("keys.useStoredPassphrase")}>
            <select
              className={control}
              value={chosenPhrase}
              onChange={(event) => setChosenPhrase(event.target.value)}
            >
              <option value="">{t("keys.choosePassphraseName")}</option>
              {phrases.map((credential) => (
                <option key={credential.name} value={credential.name}>
                  {credential.name}
                </option>
              ))}
            </select>
          </FieldRow>
          <Button
            disabled={chosenPhrase === ""}
            onClick={() => onAssignPhrase(item)}
          >
            {t("keys.useThisPassphrase")}
          </Button>
        </div>
      )}
    </KeyFormFrame>
  );
}

export function StoredPassphrasePanel({
  form,
  storedPhrases,
  failure,
  onAssign,
  onUnassign,
  onStoreAndAssign,
  onCancel,
}: {
  form: ReturnType<typeof useStoredPassphraseForm>;
  storedPhrases: ReturnType<typeof useStoredPhrases>;
  failure: string;
  onAssign: (item: KeyItem) => void;
  onUnassign: (item: KeyItem) => void;
  onStoreAndAssign: (item: KeyItem) => Promise<unknown>;
  onCancel: () => void;
}) {
  const t = useTranslate();
  const submission = usePendingResult();
  const item = form.managingPassphrase;
  if (item === null) return null;
  const { phrases, dedicatedPhrasePaths, chosenPhrase, setChosenPhrase } =
    storedPhrases;
  const nameProblem = typedNameProblemMessage(t, "credential", form.storedPhraseName);
  return (
    <PageSection
      heading={t("keys.storedPassphraseHeading", { path: item.relativePath })}
      headingId="stored-passphrase-heading"
      hint={t("keys.storedPassphraseNote")}
    >
      <div className="flex flex-col gap-4">
      {!hasStoredFor(phrases, dedicatedPhrasePaths, item) ? null : (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-card p-3">
          <p className="grow text-sm text-ink">
            {dedicatedStoredFor(dedicatedPhrasePaths, item)
              ? t("keys.usesDedicatedPassphrase")
              : t("keys.usesStoredPassphrase", {
                  name: namedStoredFor(phrases, item)!.name,
                })}
          </p>
          <Button onClick={() => onUnassign(item)}>
            {t("keys.unassignPassphrase")}
          </Button>
        </div>
      )}

      {phrases.length === 0 ? null : (
        <div className="flex flex-wrap items-end gap-3">
          <Field label={t("keys.useStoredPassphrase")}>
            <select
              className={control}
              value={chosenPhrase}
              onChange={(event) => setChosenPhrase(event.target.value)}
            >
              <option value="">{t("keys.choosePassphraseName")}</option>
              {phrases.map((credential) => (
                <option key={credential.name} value={credential.name}>
                  {credential.name}
                </option>
              ))}
            </select>
          </Field>
          <Button disabled={chosenPhrase === ""} onClick={() => onAssign(item)}>
            {t("keys.useThisPassphrase")}
          </Button>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t("keys.newStoredPassphraseName")} error={nameProblem}>
          <input
            value={form.storedPhraseName}
            onChange={(event) => form.setStoredPhraseName(event.target.value)}
            className={control}
          />
        </Field>
        <Field label={t("keys.newStoredPassphraseValue")} interactiveChildren>
          <PasswordInput
            label={t("keys.newStoredPassphraseValue")}
            value={form.storedPhraseSecret}
            onChange={form.setStoredPhraseSecret}
          />
        </Field>
      </div>
      {failure === "" ? null : <Notice tone="danger">{failure}</Notice>}
      <ActionArea placement="inline">
        <Button onClick={onCancel}>{t("keys.cancel")}</Button>
        <Button
          kind="primary"
          busy={submission.pending}
          busyLabel={t("busy.saving")}
          disabled={
            form.storedPhraseName === "" || nameProblem !== "" || form.storedPhraseSecret === ""
          }
          onClick={() => submission.watch(onStoreAndAssign(item))}
        >
          {t("keys.storeAndUsePassphrase")}
        </Button>
      </ActionArea>
      </div>
    </PageSection>
  );
}

export function RelocateResult({
  result,
  onClose,
}: {
  result: RelocateKeyResponse | null;
  onClose: () => void;
}) {
  const t = useTranslate();
  if (result === null) return null;
  return (
    <section
      aria-labelledby="relocate-result-heading"
      className="flex flex-col gap-2 text-sm"
    >
      <h3 id="relocate-result-heading" className={sectionHeading}>
        {result.blockers.length > 0
          ? t("keys.relocateRefused")
          : t("keys.relocateDone", { path: result.relativePath })}
      </h3>
      {result.blockers.length > 0 && (
        <Notice tone="danger">
          <span className="flex min-w-0 flex-col gap-1">
            {result.blockers.map((blocker) => (
              <span key={blocker}>{describeBlocker(blocker, t)}</span>
            ))}
          </span>
        </Notice>
      )}
      {result.files.length > 0 && (
        <>
          <h4 className="text-xs text-ink-muted">
            {t("keys.relocateMoved")}
          </h4>
          <ul className="font-mono text-xs text-ink-muted">
            {result.files.map((file) => (
              <li key={file.from}>
                {t("keys.relocateFilePair", { from: file.from, to: file.to })}
              </li>
            ))}
          </ul>
        </>
      )}
      {result.references.length > 0 && (
        <>
          <h4 className="text-xs text-ink-muted">
            {t("keys.relocateRewritten")}
          </h4>
          <ul className="text-xs text-ink-muted">
            {result.references.map((reference) => (
              <li
                key={`${reference.configPath}:${reference.line}:${reference.from}`}
              >
                {t("keys.relocateReference", {
                  directive: reference.directive,
                  from: reference.from,
                  to: reference.to,
                  path: reference.configPath,
                  line: reference.line,
                })}
              </li>
            ))}
          </ul>
        </>
      )}
      {result.skipped.length > 0 && (
        <p className="text-ink-muted">
          {t("keys.relocateSkipped", { paths: result.skipped.join(", ") })}
        </p>
      )}
      {result.notes.map((note) => (
        <p key={note} className="text-notice-ink">
          {note in noteLabels ? t(noteLabels[note]!) : note}
        </p>
      ))}
      <div>
        <Button onClick={onClose}>{t("keys.close")}</Button>
      </div>
    </section>
  );
}
