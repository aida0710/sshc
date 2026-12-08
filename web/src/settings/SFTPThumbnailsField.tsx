import { useTranslate } from "../i18n/context";
import { SettingRow } from "./SettingRow";
import { CheckboxField } from "../ui/form";
import { presetInterfaceOf } from "./presetInterface";
import { usePresetInterfaceEdit, useSettingsDraft } from "./settingsDraftContext";

// SFTP の一覧に画像のサムネイルを出すか。画面の設定なので、編集しているプリセット（presetId）に置く。
export function SFTPThumbnailsField({ presetId }: { presetId: string }) {
  const t = useTranslate();
  const { document } = useSettingsDraft();
  const editInterface = usePresetInterfaceEdit(presetId);
  return (
    <SettingRow setting="sftp-thumbnails" label={t("sftp.settingsThumbnailsRow")} interactiveChildren>
      <CheckboxField
        label={t("sftp.settingsThumbnails")}
        hint={t("sftp.settingsThumbnailsHint")}
        checked={presetInterfaceOf(document, presetId).hideSFTPThumbnails !== true}
        onChange={(checked) => editInterface("hideSFTPThumbnails", (current) => ({ ...current, hideSFTPThumbnails: !checked }))}
      />
    </SettingRow>
  );
}
