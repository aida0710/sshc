import { SettingsLoadState } from "./SettingsLoadState";
import { useTranslate } from "../i18n/context";
import { isLocale, locales, localeLabelKeys } from "../i18n/locale";
import { control } from "../ui/form";
import { PageSection } from "../ui/page";
import { IntegerSetting } from "./IntegerSetting";
import { SettingRow } from "./SettingRow";
import { useSettingsDraft } from "./settingsDraftContext";
import { SettingsSection } from "./SettingsSection";
import { useGlobalSettings } from "./useGlobalSettings";

// The background library's limit, in MiB (application.MinBackgroundCapacityMiB, MaxBackgroundCapacityMiB,
// DefaultBackgroundCapacityMiB).
const minimumBackgroundCapacity = 1;
const maximumBackgroundCapacity = 1024;
const defaultBackgroundCapacity = 16;
const mebibyte = 1 << 20;

// どのページの話題でもない、全体の設定（どのマシン・どのプリセットでも同じ値）: 表示言語と背景画像ライブラリの容量。
// セッションと転送の全体の設定は、それぞれのページにある（SharedConnectionSettings、SharedTransferSettings）。
// ofRemote は、リモートセッションのエンジンの設定を出しているか。画面の言語はこのマシンのものなので、そこには出さない。
export function GeneralSettingsSection({ showHeading, ofRemote }: { showHeading: boolean; ofRemote: boolean }) {
  const t = useTranslate();
  const { document } = useSettingsDraft();
  const { global, change } = useGlobalSettings();

  // 選ぶ欄の値を下書きに置く。既定の値（""、既定の容量）を選んだら、全体の設定から消す。行の戻すボタンも同じ形で使う。
  const setLanguage = (chosen: string) =>
    change("language", ({ language: _previous, ...settings }) => isLocale(chosen) ? { ...settings, language: chosen } : settings);
  const setBackgroundCapacity = (capacityMiB: number) => change("backgrounds", ({ backgrounds: _previous, ...settings }) =>
    capacityMiB === defaultBackgroundCapacity ? settings : { ...settings, backgrounds: { capacityMiB } });

  if (document === null) {
    return (
      <SettingsSection id="settings-general" label={t("settings.generalHeading")} icon="global" showHeading={showHeading}>
        <SettingsLoadState />
      </SettingsSection>
    );
  }
  return (
    <SettingsSection id="settings-general" label={t("settings.generalHeading")} icon="global" showHeading={showHeading}>
      <div className="flex flex-col gap-3.5 md:gap-5">
        {/* 画面の言語は、このマシンの設定から読む（i18n/context.tsx）。接続先の言語は、接続先自身の画面のもの。 */}
        {ofRemote ? null : <PageSection heading={t("settings.generalDisplayHeading")}>
          <div>
            <SettingRow setting="language" label={t("settings.languageLabel")}
              reset={{ changed: global.language !== undefined, onReset: () => setLanguage("") }}>
              <select className={control} value={global.language ?? ""} onChange={(event) => setLanguage(event.target.value)}>
                <option value="">{t("settings.languageBrowser")}</option>
                {locales.map((locale) => <option key={locale} value={locale}>{t(localeLabelKeys[locale])}</option>)}
              </select>
            </SettingRow>
          </div>
        </PageSection>}
        <PageSection heading={t("settings.generalBackgroundsHeading")}>
          <div>
            <SettingRow setting="background-capacity" label={t("settings.backgroundCapacityLabel")} hint={t("terminal.backgroundCapacityHint")}
              reset={{ changed: (global.backgrounds?.capacityMiB ?? defaultBackgroundCapacity) !== defaultBackgroundCapacity, onReset: () => setBackgroundCapacity(defaultBackgroundCapacity) }}>
              <IntegerSetting label={t("settings.backgroundCapacityLabel")}
                value={(global.backgrounds?.capacityMiB ?? defaultBackgroundCapacity) * mebibyte}
                min={minimumBackgroundCapacity} max={maximumBackgroundCapacity} scale={mebibyte} unit="MiB" widthClass="w-[80px]"
                onChange={(value) => setBackgroundCapacity(value / mebibyte)} />
            </SettingRow>
          </div>
        </PageSection>
      </div>
    </SettingsSection>
  );
}
