import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { presetInterfaceOf } from "../settings/presetInterface";
import { usePresetInterfaceEdit, useSettingsDraft } from "../settings/settingsDraftContext";
import { CheckboxField } from "../ui/form";
import { PageSection } from "../ui/page";

type KeyboardSwitch = "reopenKeyboardOnReturn" | "openKeyboardManually";

const switches: { field: KeyboardSwitch; label: MessageKey; hint: MessageKey }[] = [
  { field: "reopenKeyboardOnReturn", label: "keyBar.reopenKeyboardOnReturn", hint: "keyBar.reopenKeyboardOnReturnHint" },
  { field: "openKeyboardManually", label: "keyBar.openKeyboardManually", hint: "keyBar.openKeyboardManuallyHint" },
];

// KeyboardOpeningSettings は、スマホのキーボードをいつ開くかを、編集しているプリセット（presetId）に置く。どちらも
// オフが今までの動きで、オフに戻したものはプリセットから消す（選んだものだけを持つ）。
export function KeyboardOpeningSettings({ presetId }: { presetId: string }) {
  const t = useTranslate();
  const { document } = useSettingsDraft();
  const editInterface = usePresetInterfaceEdit(presetId);
  const settings = presetInterfaceOf(document, presetId);
  return (
    <PageSection heading={t("keyBar.keyboardHeading")}>
      <div className="flex flex-col gap-3">
        {switches.map(({ field, label, hint }) => (
          <CheckboxField key={field} label={t(label)} hint={t(hint)} checked={settings[field] === true}
            onChange={(checked) => editInterface(field, (current) => ({ ...current, [field]: checked ? true : undefined }))} />
        ))}
      </div>
    </PageSection>
  );
}
