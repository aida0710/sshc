import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { presetInterfaceOf } from "../settings/presetInterface";
import { usePresetInterfaceEdit, useSettingsDraft } from "../settings/settingsDraftContext";
import { SettingAnchor } from "../settings/SettingRow";
import { CheckboxField } from "../ui/form";
import { PageSection } from "../ui/page";

type KeyboardSwitch = "reopenKeyboardOnReturn" | "openKeyboardManually";

// setting は、設定の検索と URL が指す項目の id（settings/settingsItems.ts）。
const switches: { field: KeyboardSwitch; setting: string; label: MessageKey; hint: MessageKey }[] = [
  { field: "reopenKeyboardOnReturn", setting: "reopen-keyboard", label: "keyBar.reopenKeyboardOnReturn", hint: "keyBar.reopenKeyboardOnReturnHint" },
  { field: "openKeyboardManually", setting: "open-keyboard-manually", label: "keyBar.openKeyboardManually", hint: "keyBar.openKeyboardManuallyHint" },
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
        {switches.map(({ field, setting, label, hint }) => (
          <SettingAnchor key={field} setting={setting}>
            <CheckboxField label={t(label)} hint={t(hint)} checked={settings[field] === true}
              onChange={(checked) => editInterface(field, (current) => ({ ...current, [field]: checked ? true : undefined }))} />
          </SettingAnchor>
        ))}
      </div>
    </PageSection>
  );
}
