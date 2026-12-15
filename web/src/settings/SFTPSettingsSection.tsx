import { SettingsLoadState } from "./SettingsLoadState";
import { useTranslate } from "../i18n/context";
import { defaultLargeFileChunkBytes, defaultLargeFileParallelism, defaultLargeFileThreshold, defaultTransferConcurrency } from "../sftp/transferDefaults";
import { TransferSettingsForm, type PresetTransferSettings } from "../sftp/TransferSettingsForm";
import { SettingsSection } from "./SettingsSection";
import { SharedTransferSettings } from "./SharedTransferSettings";
import { useSettingsDraft } from "./settingsDraftContext";
import type { SettingsPreset } from "./settingsStore";

const defaultTransferSettings: PresetTransferSettings = {
  maxConcurrent: defaultTransferConcurrency,
  largeFileThresholdBytes: defaultLargeFileThreshold,
  largeFileParallelism: defaultLargeFileParallelism,
  largeFileChunkBytes: defaultLargeFileChunkBytes,
  speedLimitBytesPerSecond: 0,
  excludePatterns: [],
};

// storedTransferSettings leaves out every setting still at its default, so a preset holds only what was chosen.
function storedTransferSettings(settings: PresetTransferSettings): SettingsPreset["fileTransfers"] {
  const chosen = Object.fromEntries(Object.entries(settings).filter(([key, value]) =>
    JSON.stringify(value) !== JSON.stringify(defaultTransferSettings[key as keyof PresetTransferSettings])));
  return Object.keys(chosen).length === 0 ? undefined : chosen;
}

// sshc エンジンが読む SFTP の設定: 同時に動かす転送の数、大きなファイルの分け方、速度の上限、除外。選んでいる
// エンジンのものを編集する。presetId は、そのエンジンが使うプリセットである。
// 下に、全マシン共通の転送の設定を続ける。一覧にサムネイルを出すかは画面の
// 設定で、Appearance のページにある。
export function SFTPSettingsSection({ presetId, showHeading }: { presetId: string; showHeading: boolean }) {
  const t = useTranslate();
  const { document, editPreset } = useSettingsDraft();
  const preset = document?.presets.find((candidate) => candidate.id === presetId);
  const settings: PresetTransferSettings = { ...defaultTransferSettings, ...preset?.fileTransfers };

  function change<Field extends keyof PresetTransferSettings>(field: Field, value: PresetTransferSettings[Field]) {
    editPreset(presetId, `fileTransfers.${field}`, ({ fileTransfers: saved, ...current }) => {
      const stored = storedTransferSettings({ ...defaultTransferSettings, ...saved, [field]: value });
      return stored === undefined ? current : { ...current, fileTransfers: stored };
    });
  }

  return (
    <SettingsSection id="settings-sftp" label={t("sftp.settingsHeading")} icon="files" showHeading={showHeading}>
      {document === null
        ? <SettingsLoadState />
        : (
          <div className="flex flex-col gap-3.5 md:gap-5">
            <TransferSettingsForm settings={settings} defaults={defaultTransferSettings} onChange={change} />
            <SharedTransferSettings />
          </div>
        )}
    </SettingsSection>
  );
}
