import { useEffect, useId, useRef, useState } from "react";
import type { CredentialKind } from "../api/credentials";
import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { FieldProblems } from "../ui/FieldProblems";
import { control, Field, sectionHeading } from "../ui/form";
import { InlinePanel } from "../ui/InlinePanel";
import { typedNameProblemMessage } from "../ui/nameProblemMessage";
import { phoneCardFrame } from "../ui/page";
import { PasswordField } from "../ui/PasswordField";
import { hasOnScreenKeyboard } from "../ui/softKeyboard";
import { mobileViewportQuery, useMediaQuery } from "../ui/useMediaQuery";
import { Button } from "../ui/surface";
import { ActionArea } from "../ui/ActionArea";
import { useInputLostOnLock } from "../routing/useDraftAcrossLock";

const headingKeys: Record<CredentialKind, MessageKey> = {
  password: "secrets.addPassword",
  key_passphrase: "secrets.addPassphrase",
  totp: "secrets.addTOTP",
};

const valueLabelKeys: Record<CredentialKind, MessageKey> = {
  password: "secrets.passwordValue",
  key_passphrase: "secrets.passphraseValue",
  totp: "secrets.newTOTPValue",
};

// CredentialAddPanel is what the page's ［＋ 追加］ opens above the list: a name and the value. Saving
// resolves true once the credential is stored, and the panel is closed by the page then.
export function CredentialAddPanel({ kind, onStore, onCancel }: {
  kind: CredentialKind;
  onStore: (name: string, secret: string) => Promise<boolean>;
  onCancel: () => void;
}) {
  const t = useTranslate();
  const headingId = useId();
  const nameProblemId = useId();
  const nameInput = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const nameProblem = typedNameProblemMessage(t, "credential", name);
  const [secret, setSecret] = useState("");
  useInputLostOnLock(name !== "" || secret !== "");
  const [saving, setSaving] = useState(false);
  const compact = useMediaQuery(mobileViewportQuery);

  useEffect(() => {
    if (!hasOnScreenKeyboard()) nameInput.current?.focus();
  }, []);

  async function store() {
    setSaving(true);
    const stored = await onStore(name, secret);
    if (!stored) setSaving(false);
  }

  return (
    <InlinePanel className="mb-3">
      <section aria-labelledby={headingId} className={`flex flex-col gap-3 ${compact ? `${phoneCardFrame} px-3.5 py-3` : "rounded-inset bg-well p-3"}`}>
        <h3 id={headingId} className={sectionHeading}>{t(headingKeys[kind])}</h3>
        <div className="grid gap-3 @2xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] @2xl:items-end">
          <Field label={t("secrets.credentialName")}>
            <input ref={nameInput} value={name} onChange={(event) => setName(event.target.value)} disabled={saving} className={control}
              aria-invalid={nameProblem !== ""} aria-describedby={nameProblem === "" ? undefined : nameProblemId} />
          </Field>
          <PasswordField label={t(valueLabelKeys[kind])} value={secret} onChange={setSecret} disabled={saving} />
          <ActionArea placement="inline">
            <Button onClick={onCancel}>{t("secrets.cancel")}</Button>
            <Button kind="primary" busy={saving} busyLabel={t("busy.saving")} disabled={name === "" || nameProblem !== "" || secret === ""} onClick={() => void store()}>
              {t("secrets.save")}
            </Button>
          </ActionArea>
        </div>
        {/* 欄は下の端でそろえて並べるので、名前の欄の中に出すと、名前の欄だけが上にずれる。 */}
        <FieldProblems problems={[{ id: nameProblemId, field: t("secrets.credentialName"), text: nameProblem }]} />
      </section>
    </InlinePanel>
  );
}
