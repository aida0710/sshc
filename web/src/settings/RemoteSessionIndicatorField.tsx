import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { remoteSessionIndicatorOf, remoteSessionIndicators, withRemoteSessionIndicator, type RemoteSessionIndicator } from "../theme/remoteSessionIndicator";
import { SettingRow } from "./SettingRow";
import { Segmented } from "../ui/surface";
import { useSettingsDraft } from "./settingsDraftContext";

const indicatorLabelKeys: Record<RemoteSessionIndicator, MessageKey> = {
  frame: "runTarget.indicator.frame",
  label: "runTarget.indicator.label",
  none: "runTarget.indicator.none",
};

// RemoteSessionIndicatorField は、編集しているプリセットの、リモートセッションを選んでいる間に画面へ出すもの
// （枠とラベル、ラベルだけ、表示なし）を選ぶ欄。
export function RemoteSessionIndicatorField({ presetId }: { presetId: string }) {
  const t = useTranslate();
  const { document, editPreset } = useSettingsDraft();
  const preset = document?.presets.find((candidate) => candidate.id === presetId) ?? { id: presetId };
  return (
    <SettingRow setting="remote-session-indicator" label={t("runTarget.indicator")} interactiveChildren>
      <Segmented
        label={t("runTarget.indicator")}
        value={remoteSessionIndicatorOf(preset)}
        options={remoteSessionIndicators.map((option) => ({ value: option, label: t(indicatorLabelKeys[option]) }))}
        onChange={(next) => editPreset(presetId, "appearance.remoteSessionIndicator", (current) => withRemoteSessionIndicator(current, next))}
      />
    </SettingRow>
  );
}
