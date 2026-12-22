import { useTranslate } from "../i18n/context";
import { CheckboxField } from "../ui/form";
import { presetInterfaceOf } from "./presetInterface";
import { SettingRow } from "./SettingRow";
import { usePresetInterfaceEdit, useSettingsDraft } from "./settingsDraftContext";

// PC 向けの表示（desktopOptimization.ts）を使うか。画面の設定なので、編集しているプリセット（presetId）に置く。
// 既定のオンは書かず、切ったときだけ off を書く。
export function DesktopOptimizationField({ presetId }: { presetId: string }) {
  const t = useTranslate();
  const { document } = useSettingsDraft();
  const editInterface = usePresetInterfaceEdit(presetId);
  return (
    <SettingRow setting="desktop-optimization" label={t("appearance.desktopOptimizationRow")} interactiveChildren>
      <CheckboxField
        label={t("appearance.desktopOptimization")}
        hint={t("appearance.desktopOptimizationHint")}
        checked={presetInterfaceOf(document, presetId).desktopOptimization !== "off"}
        onChange={(checked) => editInterface("desktopOptimization", (current) => ({ ...current, desktopOptimization: checked ? undefined : "off" }))}
      />
    </SettingRow>
  );
}
