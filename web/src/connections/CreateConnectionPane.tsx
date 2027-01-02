import { useRef } from "react";
import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { keyListPath } from "../keys/organizer";
import { FieldRow, FieldRowNote, editorContainer } from "../ui/FieldRow";
import { control, Field, hintText } from "../ui/form";
import { Icon } from "../ui/icons";
import { PasswordInput } from "../ui/PasswordField";
import { FieldProblems } from "../ui/FieldProblems";
import { scrollFade, useScrollGoesOn } from "../ui/useScrollGoesOn";
import { Button, Notice } from "../ui/surface";
import { authenticationNeedsVault, creationDraftName, type CreateConnectionAuthenticationKind, type CreateConnectionDraft, type CreationPrerequisite } from "./createConnectionDraft";
import { ConnectionRouteFields } from "./ConnectionRouteFields";
import { ConnectionVaultUnlock } from "./ConnectionVaultUnlock";
import { EditorSection } from "./EditorSection";
import { groupDefaultValue } from "./groupDefaults";
import { NewGroupField } from "./NewGroupField";
import { useCreateConnectionForm, type CreateConnectionFormOptions } from "./useCreateConnectionForm";
import { useReportDirty } from "./useReportDirty";
import { useDraftHeldOnLock } from "../routing/useDraftAcrossLock";
import { asciiTextEntry, hasOnScreenKeyboard } from "../ui/softKeyboard";
import { PanelState } from "../ui/PanelState";

const authenticationChoices: readonly [CreateConnectionAuthenticationKind, MessageKey][] = [
  ["identity_file", "conn.createIdentityFile"],
  ["dedicated_password", "conn.basicPasswordDedicated"],
  ["saved_password", "conn.createSavedPassword"],
  ["new_shared_password", "conn.createNewSharedPassword"],
  ["ask_on_connect", "conn.createAskOnConnect"],
];

type CreateConnectionPaneProps = CreateConnectionFormOptions & {
  onCancel: () => void;
  // onCreateGroup は、グループを作れたかを返す。無ければ［新しいグループ］を出さない。
  onCreateGroup?: ((name: string) => Promise<boolean>) | undefined;
  onOpenPrerequisite?: ((section: CreationPrerequisite, draft: CreateConnectionDraft) => void) | undefined;
  onDirtyChange?: ((dirty: boolean) => void) | undefined;
};


// CreateConnectionPane は、Connections の右の欄で開く新しい接続の欄である。入力のためにほかの操作を止める
// モーダルにはせず、一覧やグループはそのまま触れる。作成するまで設定ファイルには何も書かない。
type ProblemField = "alias" | "hostName" | "user" | "port";

// 問題の文の id。新しい接続先の欄は画面に1組だけなので、入力欄の id と同じく決まった名前にする。
const problemIds: Record<ProblemField, string> = {
  alias: "create-connection-name-problem",
  hostName: "create-connection-hostname-problem",
  user: "create-connection-user-problem",
  port: "create-connection-port-problem",
};

export function CreateConnectionPane({
  onCancel,
  onCreateGroup,
  onOpenPrerequisite,
  onDirtyChange,
  ...formOptions
}: CreateConnectionPaneProps) {
  const t = useTranslate();
  const { groups } = formOptions;
  const form = useCreateConnectionForm(formOptions);
  const { values, fieldErrors, touched } = form;
  useReportDirty(form.dirty, onDirtyChange);
  useDraftHeldOnLock(creationDraftName, form.dirty ? form.safeDraft() : null, form.secretsTyped ? "secrets" : "nothing");

  const defaultUser = values.group === "" ? "" : groupDefaultValue(groups, values.group, "User");
  const defaultPort = values.group === "" ? "" : groupDefaultValue(groups, values.group, "Port");
  const { defaultJump } = form;
  // 欄の問題は、その欄から一度離れたあとで出す。打っている途中には出さない。
  const visibleProblem = (field: keyof typeof fieldErrors) => (touched.has(field) ? fieldErrors[field] : "");
  // 問題の文は欄を並べたまとまりの下に出す（FieldProblems）。欄は、文が出ているときだけ aria-describedby でそれを指す。
  const problemId = (field: ProblemField) => (visibleProblem(field) === "" ? undefined : problemIds[field]);

  function cancel() {
    form.clearSecrets();
    form.clearError();
    onCancel();
  }

  function openPrerequisite(section: CreationPrerequisite) {
    const draft = form.safeDraft();
    form.clearSecrets();
    form.clearError();
    onOpenPrerequisite?.(section, draft);
  }

  // フォームはボタンの帯の上で流れる。下に続きがあるあいだ、フォームの下の端をぼかす。
  const scrollArea = useRef<HTMLDivElement>(null);
  const formGoesOn = useScrollGoesOn(scrollArea, "bottom");

  const passwordNeedsVault = form.vault !== null && !form.vault.unlocked && authenticationNeedsVault(values.authentication);

  return (
    <form
      aria-labelledby="create-connection-heading"
      onSubmit={(event) => void form.submit(event)}
      className={`${editorContainer} flex min-h-0 flex-1 flex-col`}
    >
      {/* 縦に流れる枠は横のはみ出しも切る。欄のフォーカスの枠（外へ4px）が欠けないよう、左右に同じだけ余白を取る。 */}
      <div ref={scrollArea} className={`-mx-1 flex min-h-0 flex-1 flex-col overflow-y-auto px-1 ${formGoesOn ? scrollFade.bottom : ""}`}>
        <header className="mb-3.5 flex items-center gap-2.5">
          <span aria-hidden="true" className="flex size-[34px] shrink-0 items-center justify-center rounded-inset bg-select-fill text-accent">
            <Icon name="plus" className="size-4" />
          </span>
          <div className="min-w-0">
            <h3 id="create-connection-heading" className="text-base font-semibold text-ink">{t("conn.createTitle")}</h3>
            <p className="text-xs text-ink-faint">{t("conn.createDescription")}</p>
          </div>
        </header>

        {form.error === "" ? null : <div className="mb-3.5"><Notice tone="danger" onDismiss={form.clearError}>{form.error}</Notice></div>}

        <EditorSection title={t("conn.createNameSection")}>
          <div className="grid gap-2.5 wide-editor:grid-cols-2">
            <div>
              <Field label={t("conn.createName")}>
                <input {...asciiTextEntry}
                  id="create-connection-name"
                  autoFocus={!hasOnScreenKeyboard()}
                  value={values.alias}
                  placeholder={form.suggestedAlias}
                  onChange={(event) => form.setAlias(event.target.value)}
                  onBlur={() => form.touch("alias")}
                  aria-invalid={visibleProblem("alias") !== ""}
                  aria-describedby={problemId("alias")}
                  className={`${control} font-name`}
                />
              </Field>
            </div>
            <div>
              <Field label={t("conn.createGroup")}>
                <select id="create-connection-group" value={values.group} onChange={(event) => form.setGroup(event.target.value)} className={control}>
                  <option value="">{t("conn.createNoGroup")}</option>
                  {groups.map((candidate) => <option key={candidate.name} value={candidate.name}>{candidate.name}</option>)}
                </select>
              </Field>
              {/* 接続名の欄の横に置く。下に置くと、接続名から離れたときに出る問題の文で押す前に位置がずれる。 */}
              {onCreateGroup === undefined ? null : (
                <NewGroupField groupNames={groups.map((candidate) => candidate.name)} onCreate={onCreateGroup} onCreated={form.setGroup} />
              )}
            </div>
          </div>
          <FieldProblems className="mt-1.5" problems={[{ id: problemIds.alias, field: t("conn.createName"), text: visibleProblem("alias") }]} />
        </EditorSection>

        <EditorSection title={t("conn.createConnectionSection")}>
          <div className="grid grid-cols-[minmax(0,1fr)_5.25rem] gap-2.5 wide-editor:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_5.25rem]">
            <div className="col-span-2 wide-editor:col-span-1">
              <Field label={t("conn.createHostName")}>
                <input {...asciiTextEntry}
                  id="create-connection-hostname"
                  required
                  value={values.hostName}
                  onChange={(event) => form.setHostName(event.target.value)}
                  onBlur={() => form.touch("hostName")}
                  aria-invalid={visibleProblem("hostName") !== ""}
                  aria-describedby={problemId("hostName")}
                  className={`${control} font-mono`}
                />
              </Field>
            </div>
            <div>
              <Field label={t("conn.createUser")}>
                <input {...asciiTextEntry}
                  id="create-connection-user"
                  value={values.user}
                  placeholder={defaultUser}
                  onChange={(event) => form.setUser(event.target.value)}
                  onBlur={() => form.touch("user")}
                  aria-invalid={visibleProblem("user") !== ""}
                  aria-describedby={problemId("user")}
                  className={`${control} font-mono`}
                />
              </Field>
            </div>
            <div>
              <Field label={t("conn.createPort")}>
                <input {...asciiTextEntry}
                  id="create-connection-port"
                  // type="number" にすると、数字でない字が混ざった値が空で届き、ポートを指定しないのと見分けられない。
                  inputMode="numeric"
                  value={values.port}
                  placeholder={defaultPort === "" ? "22" : defaultPort}
                  onChange={(event) => form.setPort(event.target.value)}
                  onBlur={() => form.touch("port")}
                  aria-invalid={visibleProblem("port") !== ""}
                  aria-describedby={problemId("port")}
                  className={`${control} font-mono`}
                />
              </Field>
            </div>
            <div className="col-span-full">
              <ConnectionRouteFields
                hostName={values.hostName === "" ? null : values.hostName}
                jump={{ value: values.proxyJump, candidates: form.jumpCandidates, defaultJump, onChange: form.setProxyJump }}
                vpn={{ value: values.vpn, profiles: formOptions.vpnProfiles ?? [], onChange: form.setVPN }}
              />
            </div>
          </div>
          <FieldProblems
            className="mt-1.5"
            problems={[
              { id: problemIds.hostName, field: t("conn.createHostName"), text: visibleProblem("hostName") },
              { id: problemIds.user, field: t("conn.createUser"), text: visibleProblem("user") },
              { id: problemIds.port, field: t("conn.createPort"), text: visibleProblem("port") },
            ]}
          />
          {defaultUser === "" && defaultPort === "" && defaultJump === "" ? null : (
            <p className={`mt-1.5 ${hintText}`}>{t("conn.createGroupDefaults", { group: values.group })}</p>
          )}
        </EditorSection>

        <EditorSection title={t("conn.createAuthenticationSection")}>
          {form.loading ? <PanelState layout="line" tone="loading" title={t("conn.createLoadingOptions")} className="mb-1.5" /> : null}
          <div>
            <FieldRow density="editor" label={t("conn.createAuthenticationMethod")}>
              <select
                value={values.authentication}
                disabled={form.loading}
                onChange={(event) => form.chooseAuthentication(event.target.value as CreateConnectionAuthenticationKind)}
                className={control}
              >
                {authenticationChoices.map(([kind, label]) => <option key={kind} value={kind}>{t(label)}</option>)}
              </select>
            </FieldRow>

            {form.vault !== null && passwordNeedsVault ? (
              <FieldRowNote density="editor">
                <ConnectionVaultUnlock
                  vault={form.vault}
                  masterPassword={values.masterPassword}
                  onMasterPasswordChange={form.setMasterPassword}
                  masterConfirmation={values.masterConfirmation}
                  onMasterConfirmationChange={form.setMasterConfirmation}
                  canOpen={form.canOpenVault}
                  busy={form.vaultBusy}
                  onOpen={() => void form.openVault()}
                />
              </FieldRowNote>
            ) : null}

            {values.authentication === "identity_file" ? (
              <>
                <FieldRow density="editor" label={t("conn.createPrivateKey")}>
                  <select value={values.keyId} onChange={(event) => form.setKeyId(event.target.value)} className={control}>
                    <option value="">{t(form.privateKeys.length === 0 ? "conn.createNoPrivateKeys" : "conn.basicAgentOrInherited")}</option>
                    {form.privateKeys.map((key) => (
                      <option key={key.id} value={key.id}>{keyListPath(key.relativePath)}</option>
                    ))}
                  </select>
                </FieldRow>
                {form.loading || form.privateKeys.length > 0 ? null : (
                  <FieldRowNote density="editor">
                    <Button className="self-start" onClick={() => openPrerequisite("Keys")}>{t("conn.createCreatePrivateKey")}</Button>
                  </FieldRowNote>
                )}
              </>
            ) : values.authentication === "ask_on_connect" || passwordNeedsVault || form.vault === null ? null : values.authentication === "dedicated_password" ? (
              <FieldRow density="editor" label={t("conn.createConnectionPassword")} hint={t("conn.createDedicatedHint")} interactiveChildren>
                <PasswordInput label={t("conn.createConnectionPassword")} value={values.dedicatedPassword} onChange={form.setDedicatedPassword} />
              </FieldRow>
            ) : values.authentication === "saved_password" ? (
              <FieldRow density="editor" label={t("conn.createChooseSavedPassword")} hint={t("conn.createSavedHint")}>
                <select value={values.savedCredential} onChange={(event) => form.setSavedCredential(event.target.value)} className={control}>
                  {form.credentials.length === 0 ? <option value="">{t("conn.createNoSavedPasswords")}</option> : null}
                  {form.credentials.map((credential) => (
                    <option key={credential.name} value={credential.name}>{credential.name}</option>
                  ))}
                </select>
              </FieldRow>
            ) : (
              <>
                <FieldRow density="editor" label={t("conn.createSavedPasswordName")} error={form.newCredentialError === "" ? undefined : form.newCredentialError}>
                  <input value={values.newCredential} onChange={(event) => form.setNewCredential(event.target.value)} className={control} />
                </FieldRow>
                <FieldRow density="editor" label={t("conn.createNewPassword")} interactiveChildren>
                  <PasswordInput label={t("conn.createNewPassword")} value={values.newSharedPassword} onChange={form.setNewSharedPassword} />
                </FieldRow>
              </>
            )}
          </div>
        </EditorSection>
      </div>

      {/* 欄が狭いときは、作成できない理由をボタンの上の1行に出す。帯の上には線を引かない。フォームの節の区切りの線と
          2本並んで見えるため（2026-11-25、ユーザー）。下に続きがあることは、フォームの下の端をぼかして示す。 */}
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 pt-3">
        {form.disabledReason === "" ? null : (
          <p className={`basis-full wide-editor:mr-auto wide-editor:basis-0 wide-editor:grow ${hintText}`}>{form.disabledReason}</p>
        )}
        <Button disabled={form.busy || form.vaultBusy} onClick={cancel}>{t("conn.cancelCreate")}</Button>
        <Button type="submit" kind="primary" busy={form.busy} busyLabel={t("busy.creating")} disabled={!form.canSubmit}>
          {t("conn.create")}
        </Button>
      </div>
    </form>
  );
}
