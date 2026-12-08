import { useTranslate } from "../i18n/context";
import { remoteSessionColorOf, withRemoteSessionColor } from "../theme/remoteSessionColor";
import { SettingRow } from "./SettingRow";
import { OptionalColorField } from "./OptionalColorField";
import { useSettingsDraft } from "./settingsDraftContext";

// RemoteSessionColorField は、編集しているプリセットの、リモートセッションの枠とラベルの色。接続先に色を付けた
// sshc エンジンでは、そちらを使う。
export function RemoteSessionColorField({ presetId }: { presetId: string }) {
  const t = useTranslate();
  const { document, editPreset } = useSettingsDraft();
  const preset = document?.presets.find((candidate) => candidate.id === presetId) ?? { id: presetId };

  return (
    <SettingRow setting="remote-session-color" label={t("appearance.remoteSessionColor")} hint={t("appearance.remoteSessionColorHint")} interactiveChildren>
      <OptionalColorField
        label={t("appearance.remoteSessionColor")}
        color={remoteSessionColorOf(preset)}
        choiceLabels={{ standard: t("appearance.remoteSessionColor.accent"), custom: t("appearance.remoteSessionColor.custom") }}
        // いま画面にある枠の色（さし色）から始める。スタイルシートが無いときは、明るいテーマの薄紫から。
        startFrom={{ variable: "--ui-remote", withoutStyles: "#6550d0" }} // palette-exempt
        // 枠は画面の一番外側を囲むので、アプリの地の色と見分けられないと困る。
        contrastAgainst="--ui-canvas"
        labels={{
          picker: t("appearance.remoteSessionColor.picker"),
          code: t("appearance.remoteSessionColor.code"),
          lowContrast: t("appearance.remoteSessionColorLowContrast"),
        }}
        onChange={(next) => editPreset(presetId, "appearance.remoteSessionColor", (current) => withRemoteSessionColor(current, next))}
      />
    </SettingRow>
  );
}
