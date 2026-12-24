import type { ReactNode } from "react";
import { tagClass } from "../ui/Tag";
import { DisclosureSummary } from "../ui/DisclosureSummary";
import type { SyncStatus } from "../api/sync";
import { useTranslate } from "../i18n/context";
import { CheckboxField, control, sectionHeading } from "../ui/form";
import { FieldRow } from "../ui/FieldRow";
import { PageSection } from "../ui/page";
import { PasswordInput } from "../ui/PasswordField";
import { usePendingAction } from "../ui/usePendingAction";
import { Button, Notice } from "../ui/surface";
import { SyncDirectionField } from "./SyncDirectionField";
import { SyncKeySection } from "./SyncKeySection";
import { SyncWarning } from "./SyncWarning";
import { syncSetupStateKeys } from "./syncMessageKeys";
import type { SyncSetupForm } from "./useSyncSetupForm";
import { asciiTextEntry, literalTextEntry } from "../ui/softKeyboard";
import { ActionArea } from "../ui/ActionArea";
import { useInputLostOnLock } from "../routing/useDraftAcrossLock";

// Bucket settings and the shared key. Until sync is configured this is the
// whole screen; afterwards it folds away behind "manage settings". Only then is it a <details>: one
// without a summary gets the browser's own "Details" toggle, which would hide the whole setup.
export function SyncSettingsSection({ status, busy, form, checkFailure, completeFailure, keyOutcome, exportSection, onCheckSetup, onCompleteSetup, onSaveKey }: {
  status: SyncStatus;
  busy: boolean;
  form: SyncSetupForm;
  // それぞれのボタン（接続の確認、設定の保存、キーの保存）の下に置く、失敗の知らせ。キーを作れたときは、作ったキー。
  checkFailure: ReactNode;
  completeFailure: ReactNode;
  keyOutcome: ReactNode;
  // Exporting these settings for another machine; shown with the settings it exports, once sync is set up.
  exportSection: ReactNode;
  // Asks the engine what the bucket path holds before anything is saved.
  onCheckSetup: () => Promise<void>;
  onCompleteSetup: () => Promise<void>;
  onSaveKey: () => Promise<void>;
}) {
  // 押したボタンだけを busy にする（SyncOverviewCard と同じ形）。失敗は SyncPanel が文にして渡す。
  const pending = usePendingAction<"check" | "complete">();
  const t = useTranslate();
  const {
    endpoint,
    bucket,
    path,
    region,
    accessKeyId,
    secretAccessKey,
    direction,
    setupCheck,
    ownKey,
    chooseOwn,
    editingSettings,
    settingsOpen,
    editSettings,
    setEndpoint,
    setBucket,
    setPath,
    setRegion,
    setAccessKeyId,
    setSecretAccessKey,
    setDirection,
    setOwnKey,
    setChooseOwn,
    setEditingSettings,
    setSettingsOpen,
  } = form;
  // 設定し終えたあとは、［編集］を選ぶまで欄を出さない。保存した値はフォームに残るので、保存した設定と比べる。
  const bucketEdited = (!status.configured || editingSettings) && (
    endpoint !== (status.endpoint ?? "") || bucket !== (status.bucket ?? "") ||
    path !== (status.path ?? "") || region !== (status.region ?? "")
  );
  useInputLostOnLock(bucketEdited || [accessKeyId, secretAccessKey, ownKey].some((value) => value !== ""));
  const body = (
      <div className={status.configured ? "flex flex-col gap-5 pt-4" : "flex flex-col gap-[22px]"}>
        <SyncWarning />
        <PageSection
          heading={t("sync.bucketHeading")}
          actions={status.configured ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                {/* バケット名にはハイフンの無い63字もありうる。どこでも折り返さないと、枠の外へ突き抜ける。 */}
                <p className="min-w-0 [overflow-wrap:anywhere] font-mono text-xs text-ink-muted">
                  {[status.endpoint, status.bucket, status.path]
                    .filter((part) => part !== "" && part !== undefined)
                    .join("/")}

                  {status.region !== undefined && status.region !== ""
                    ? ` (${status.region})`
                    : ""}
                </p>
                {!editingSettings ? (
                  <Button onClick={() => editSettings(status)}>
                    {t("sync.editSettings")}
                  </Button>
                ) : null}
              </div>
            ) : (
              <span className={tagClass("neutral")}>
                {t("sync.notConfigured")}
              </span>
            )}
        >

          {!status.configured || editingSettings ? (
            <>
              <div>
                <FieldRow
                  label={t("sync.endpoint")}
                  hint={t("sync.endpointHint")}
                >
                  <input {...asciiTextEntry}
                    value={endpoint}
                    onChange={(event) => setEndpoint(event.target.value)}
                    // oxlint-disable-next-line sshc/no-literal-ui-text -- URL の入力例で、どの言語でも同じ
                    placeholder="https://s3.example.com"
                    className={control}
                  />
                </FieldRow>
                <FieldRow label={t("sync.bucket")}>
                  <input {...asciiTextEntry}
                    value={bucket}
                    onChange={(event) => setBucket(event.target.value)}
                    className={control}
                  />
                </FieldRow>

                <FieldRow label={t("sync.path")} hint={t("sync.pathHint")}>
                  <input {...literalTextEntry}
                    value={path}
                    onChange={(event) => setPath(event.target.value)}
                    className={control}
                  />
                </FieldRow>

                <FieldRow label={t("sync.region")} hint={t("sync.regionHint")}>
                  <input {...asciiTextEntry}
                    value={region}
                    onChange={(event) => setRegion(event.target.value)}
                    className={control}
                  />
                </FieldRow>
                <FieldRow
                  label={t("sync.accessKeyId")}
                  hint={status.accessKeySuffix ? t("sync.accessKeySaved", { suffix: status.accessKeySuffix }) : undefined}
                >
                  <input {...asciiTextEntry}
                    value={accessKeyId}
                    onChange={(event) => setAccessKeyId(event.target.value)}
                    className={control}
                  />
                </FieldRow>

                <FieldRow
                  label={t("sync.secretAccessKey")}
                  hint={t("sync.credentialsNote")}
                  interactiveChildren
                >
                  <PasswordInput
                    label={t("sync.secretAccessKey")}
                    value={secretAccessKey}
                    onChange={setSecretAccessKey}
                  />
                </FieldRow>

                {/* 設定したあとは、方向を概要の［方向を変更］で変える。ここで変えると、送り始める前に送る
                    変更を確かめる画面を通らない。バケットを編集しても、方向は今のまま保存する。 */}
                {status.configured ? null : <SyncDirectionField direction={direction} onChange={setDirection} />}
              </div>
              <div className="mt-1 flex flex-col gap-3 border-t border-line pt-4">
                {setupCheck === null ? null : (
                  <Notice
                    tone={
                      setupCheck.state === "incomplete" ? "danger" : "notice"
                    }
                  >
                    {t(syncSetupStateKeys[setupCheck.state])}
                    {setupCheck.state === "incomplete"
                      ? ` ${t("sync.setup.useAnotherPath")}`
                      : ""}
                  </Notice>
                )}
                {setupCheck === null ||
                setupCheck.state === "incomplete" ? null : (
                  <div className="flex flex-col gap-3 rounded-inset bg-well p-3">
                    <p className="text-sm text-ink">
                      {setupCheck.state === "existing"
                        ? t("sync.setup.existingKey")
                        : t("sync.setup.emptyKey")}
                    </p>
                    {setupCheck.state === "empty" ? (
                      <CheckboxField label={t("sync.keyChooseOwn")} checked={chooseOwn} onChange={setChooseOwn} />
                    ) : null}
                    {setupCheck.state === "existing" || chooseOwn ? (
                      <PasswordInput
                        label={t("sync.keyOwnValue")}
                        value={ownKey}
                        onChange={setOwnKey}
                      />
                    ) : null}
                    <Button
                      kind="primary"
                      busy={pending.running === "complete"}
                      busyLabel={t("busy.saving")}
                      disabled={
                        busy ||
                        (setupCheck.state === "existing" && ownKey === "") ||
                        (chooseOwn && ownKey === "")
                      }
                      onClick={() => void pending.start("complete", onCompleteSetup)}
                    >
                      {t("sync.setup.save")}
                    </Button>
                    {completeFailure}
                  </div>
                )}
                {/* 線は、確かめた結果とこの行を包む枠の上の線が受け持つので、行には引かない。 */}
                <ActionArea placement="inline">
                  <Button
                    busy={pending.running === "check"}
                    busyLabel={t("busy.checking")}
                    disabled={
                      busy ||
                      endpoint === "" ||
                      bucket === "" ||
                      accessKeyId === "" ||
                      secretAccessKey === ""
                    }
                    onClick={() => void pending.start("check", onCheckSetup)}
                  >
                    {t("sync.setup.check")}
                  </Button>
                  {status.configured ? (
                    <Button
                      disabled={busy}
                      onClick={() => setEditingSettings(false)}
                    >
                      {t("sync.cancelSettings")}
                    </Button>
                  ) : null}
                </ActionArea>
                {checkFailure}
              </div>
            </>
          ) : null}
        </PageSection>

        {status.configured ? (
          <SyncKeySection status={status} busy={busy} form={form} outcome={keyOutcome} onSave={onSaveKey} />
        ) : null}
        {status.configured ? exportSection : null}
      </div>
  );
  if (!status.configured) return body;
  return (
    <details
      open={settingsOpen}
      onToggle={(event) => setSettingsOpen(event.currentTarget.open)}
      className="border-t border-line pt-4"
    >
      <DisclosureSummary className={sectionHeading}>
        {t("sync.manageSettings")}
      </DisclosureSummary>
      {body}
    </details>
  );
}
