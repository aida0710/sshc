import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { CredentialKind, CredentialList, CredentialsApi } from "../api/credentials";
import { useTranslate } from "../i18n/context";
import { DraftSaveBar } from "../ui/DraftSaveBar";
import { control, Field, hintText, sectionHeading } from "../ui/form";
import { changedNameProblemMessage } from "../ui/nameProblemMessage";
import { PasswordField } from "../ui/PasswordField";
import { hasOnScreenKeyboard } from "../ui/softKeyboard";
import { Button, Notice } from "../ui/surface";
import { useAsyncOperation } from "../ui/useAsyncOperation";
import { useLoad } from "../ui/useLoad";
import { PanelState } from "../ui/PanelState";
import { credentialFailure } from "./credentialFailure";

type CredentialEditPanelProps = {
  kind: CredentialKind;
  name: string;
  api: Pick<CredentialsApi, "revealCredential" | "updateCredential">;
  onSaved: (list: CredentialList) => void;
  // onSaved also closes the panel. onClose asks the page to close it; the page asks first while there are unsaved
  // changes (onDirtyChange).
  onClose: () => void;
  onDirtyChange: (dirty: boolean) => void;
};

// CredentialEditPanel opens under the credential's row: the saved value is read from the engine, shown, and
// written back with the name, so a rename keeps the assignments. It is not a dialog, so the page stays in
// reach while it is open.
export function CredentialEditPanel({ kind, name, api, onSaved, onClose, onDirtyChange }: CredentialEditPanelProps) {
  const t = useTranslate();
  const headingId = useId();
  const reveal = useCallback(() => api.revealCredential(kind, name), [api, kind, name]);
  const revealed = useLoad(reveal);

  const heading = kind === "password"
    ? t("secrets.editPassword")
    : kind === "totp"
      ? t("secrets.editTOTP")
      : t("secrets.editPassphrase");

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3 rounded-inset bg-well p-3">
      <div>
        <h4 id={headingId} className={sectionHeading}>{heading}</h4>
        <p className={`mt-1 ${hintText}`}>{t("secrets.editNote")}</p>
      </div>
      {revealed.state === "loading" ? (
        <>
          <PanelState layout="line" tone="loading" title={t("secrets.revealing")} />
          <CloseButton onClose={onClose} />
        </>
      ) : (
        // A value that could not be read can still be replaced: the form starts empty, under the failure.
        <CredentialEditForm
          kind={kind}
          name={name}
          initialName={revealed.state === "loaded" ? revealed.value.name : name}
          initialSecret={revealed.state === "loaded" ? revealed.value.secret : ""}
          revealFailure={revealed.state === "failed" ? credentialFailure(t, revealed.error, "secrets.revealFailed") : ""}
          api={api}
          onSaved={onSaved}
          onClose={onClose}
          onDirtyChange={onDirtyChange}
        />
      )}
    </section>
  );
}

function CredentialEditForm({ kind, name, initialName, initialSecret, revealFailure, api, onSaved, onClose, onDirtyChange }: {
  kind: CredentialKind;
  name: string;
  initialName: string;
  initialSecret: string;
  revealFailure: string;
  api: Pick<CredentialsApi, "updateCredential">;
  onSaved: (list: CredentialList) => void;
  onClose: () => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const t = useTranslate();
  const [nextName, setNextName] = useState(initialName);
  const nameProblem = nextName === "" ? "" : changedNameProblemMessage(t, "credential", { name: nextName, savedName: initialName });
  const [secret, setSecret] = useState(initialSecret);
  const save = useAsyncOperation();
  const nameInput = useRef<HTMLInputElement>(null);

  // The name field appears once the saved value is read; the panel's first field then takes the focus.
  useEffect(() => {
    if (!hasOnScreenKeyboard()) nameInput.current?.focus();
  }, []);

  const changed = nextName !== initialName || secret !== initialSecret;
  // Closing the panel drops what was typed, so a panel that goes away has no changes.
  useLayoutEffect(() => {
    onDirtyChange(changed);
    return () => onDirtyChange(false);
  }, [changed, onDirtyChange]);

  async function submit() {
    await save.run(() => api.updateCredential(kind, name, { name: nextName, secret }), {
      apply: (list) => {
        onSaved(list);
      },
      describe: (caught) => credentialFailure(t, caught, "secrets.updateFailed"),
    });
  }

  const valueLabel = kind === "password"
    ? t("secrets.passwordValue")
    : kind === "totp"
      ? t("secrets.totpValue")
      : t("secrets.passphraseValue");
  const error = save.error || revealFailure;

  return (
    <>
      {error === "" ? null : <Notice tone="danger">{error}</Notice>}
      <div className="grid gap-3 @2xl:grid-cols-2">
        <Field label={t("secrets.credentialName")} error={nameProblem}>
          <input ref={nameInput} value={nextName} onChange={(event) => setNextName(event.target.value)} className={control} />
        </Field>
        <PasswordField
          label={valueLabel}
          value={secret}
          onChange={setSecret}
          initialShown={kind === "key_passphrase"}
          disabled={save.busy}
        />
      </div>
      <CloseButton onClose={onClose} disabled={save.busy} />
      {changed ? (
        <DraftSaveBar
          saving={save.busy}
          inputInvalid={nextName === "" || nameProblem !== "" || secret === ""}
          onDiscard={() => {
            setNextName(initialName);
            setSecret(initialSecret);
            save.clearError();
          }}
          onSave={() => void submit()}
        />
      ) : null}
    </>
  );
}

function CloseButton({ onClose, disabled = false }: { onClose: () => void; disabled?: boolean }) {
  const t = useTranslate();
  return (
    <div className="flex justify-end">
      <Button disabled={disabled} onClick={onClose}>{t("secrets.closeEditor")}</Button>
    </div>
  );
}
