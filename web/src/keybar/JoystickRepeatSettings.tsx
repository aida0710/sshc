import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { maxJoystickRepeatDelayMilliseconds, maxJoystickRepeatsPerSecond, minJoystickRepeatDelayMilliseconds, minJoystickRepeatsPerSecond } from "../rules/keyBar.generated";
import { presetInterfaceOf } from "../settings/presetInterface";
import { usePresetInterfaceEdit, useSettingsDraft } from "../settings/settingsDraftContext";
import type { InterfaceSettings } from "../settings/settingsStore";
import { SettingRow } from "../settings/SettingRow";
import { PageSection } from "../ui/page";
import { defaultJoystickRepeat, joystickRepeatOf } from "./joystickRepeat";

// 繰り返しまでの待ちのつまみの刻み。50ms より細かい違いは、指では分からない。
const delayStep = 50;

type RepeatField = "joystickRepeatDelayMilliseconds" | "joystickVerticalRepeatsPerSecond" | "joystickHorizontalRepeatsPerSecond";

type RepeatSlider = {
  field: RepeatField;
  // setting は、索引（settings/settingsItems.ts）の項目の id。
  setting: string;
  label: MessageKey;
  min: number;
  max: number;
  step: number;
  defaultValue: number;
  shown: (value: number) => string;
};

// JoystickRepeatSettings は、キーバーのジョイスティックを倒し続けたときの繰り返しを、編集しているプリセット
// （presetId）に置く。既定の値に戻したものは、プリセットから消す（選んだものだけを持つ）。
export function JoystickRepeatSettings({ presetId }: { presetId: string }) {
  const t = useTranslate();
  const { document } = useSettingsDraft();
  const editInterface = usePresetInterfaceEdit(presetId);
  const settings = presetInterfaceOf(document, presetId);
  const repeat = joystickRepeatOf(settings);
  const rate = (count: number) => t("keyBar.joystickRateValue", { count: String(count) });
  const sliders: (RepeatSlider & { value: number })[] = [
    {
      field: "joystickRepeatDelayMilliseconds", setting: "joystick-delay", label: "keyBar.joystickDelay", value: repeat.delayMilliseconds,
      min: minJoystickRepeatDelayMilliseconds, max: maxJoystickRepeatDelayMilliseconds, step: delayStep,
      defaultValue: defaultJoystickRepeat.delayMilliseconds,
      shown: (value) => t("keyBar.joystickDelayValue", { milliseconds: String(value) }),
    },
    {
      field: "joystickVerticalRepeatsPerSecond", setting: "joystick-vertical", label: "keyBar.joystickVertical", value: repeat.verticalPerSecond,
      min: minJoystickRepeatsPerSecond, max: maxJoystickRepeatsPerSecond, step: 1,
      defaultValue: defaultJoystickRepeat.verticalPerSecond, shown: rate,
    },
    {
      field: "joystickHorizontalRepeatsPerSecond", setting: "joystick-horizontal", label: "keyBar.joystickHorizontal", value: repeat.horizontalPerSecond,
      min: minJoystickRepeatsPerSecond, max: maxJoystickRepeatsPerSecond, step: 1,
      defaultValue: defaultJoystickRepeat.horizontalPerSecond, shown: rate,
    },
  ];

  function change(slider: RepeatSlider, value: number) {
    editInterface(slider.field, (current: InterfaceSettings) => ({ ...current, [slider.field]: value === slider.defaultValue ? undefined : value }));
  }

  return (
    <PageSection heading={t("keyBar.joystickHeading")}>
      {sliders.map((slider) => (
        <SettingRow key={slider.field} setting={slider.setting} label={t(slider.label)} hint={slider.shown(slider.value)}
          reset={{ changed: slider.value !== slider.defaultValue, onReset: () => change(slider, slider.defaultValue) }}>
          <input
            aria-label={t(slider.label)}
            type="range"
            min={slider.min}
            max={slider.max}
            step={slider.step}
            value={slider.value}
            onChange={(event) => change(slider, Number(event.target.value))}
            className="h-9 w-full max-w-md accent-accent"
          />
        </SettingRow>
      ))}
    </PageSection>
  );
}
