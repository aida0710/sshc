import { useTranslate } from "../i18n/context";
import { sizedControl } from "../ui/form";
import { PageSection } from "../ui/page";
import type { SettingsPreset } from "../settings/settingsStore";
import { TransferExclusionSettings } from "./TransferExclusionSettings";
import { IntegerSetting } from "../settings/IntegerSetting";
import { SettingRow } from "../settings/SettingRow";
import type { FieldReset } from "../ui/ResetToDefaultButton";

const concurrencyChoices = [1, 2, 3, 4, 5, 6, 7, 8];
const mebibyte = 1 << 20;
const maxLargeFileParallelism = 128;
// The API stores bytes/s; the input uses an explicit binary unit.
const kibibyte = 1024;
// Keep these bounds in step with the engine's persisted settings contract.
const maximumSpeedKiB = 1 << 20;

// PresetTransferSettings is a preset's transfer settings with the engine's defaults filled in.
export type PresetTransferSettings = Required<NonNullable<SettingsPreset["fileTransfers"]>>;

type NumberField = Exclude<keyof PresetTransferSettings, "excludePatterns">;

// Finishing transfers and reconnecting are global settings (GeneralSettingsSection), not a preset's.
// defaults は、プリセットに何も書いていないときの値。行の戻すボタンは、この値に戻す。
export function TransferSettingsForm({ settings, defaults, onChange }: {
  settings: PresetTransferSettings;
  defaults: PresetTransferSettings;
  onChange: <Field extends keyof PresetTransferSettings>(field: Field, value: PresetTransferSettings[Field]) => void;
}) {
  const t = useTranslate();
  // 数の項目だけを戻す。除外のパターンは一覧の編集で、1つずつ消せる。
  const reset = (...fields: NumberField[]): FieldReset => ({
    changed: fields.some((field) => settings[field] !== defaults[field]),
    onReset: () => fields.forEach((field) => onChange(field, defaults[field])),
  });

  return <div className="flex flex-col gap-3.5 md:gap-5">
    <PageSection heading={t("sftp.settingsTransfersHeading")}>
      {/* The rows sit in their own box so the first one, right under the heading, has no line above it. */}
      <div>
        <SettingRow setting="transfer-speed-limit" reset={reset("speedLimitBytesPerSecond")} label={t("sftp.manager.speedLimit")} hint={t("sftp.manager.speedLimitHint")}>
          <IntegerSetting label={t("sftp.manager.speedLimit")} value={settings.speedLimitBytesPerSecond}
            min={0} max={maximumSpeedKiB} scale={kibibyte} unit="KiB/s" widthClass="w-[110px]"
            onChange={(value) => onChange("speedLimitBytesPerSecond", value)} />
        </SettingRow>
        <SettingRow setting="transfer-concurrency" reset={reset("maxConcurrent")} label={t("sftp.manager.concurrency")}>
          <select aria-label={t("sftp.manager.concurrency")} value={settings.maxConcurrent} onChange={(event) => onChange("maxConcurrent", Number(event.target.value))}
            className={sizedControl("w-[120px]")}>
            {concurrencyChoices.map((choice) => <option key={choice} value={choice}>{choice}</option>)}
          </select>
        </SettingRow>
        {/* The three numbers read as one sentence; each input keeps its own name. */}
        <SettingRow setting="split-transfers" reset={reset("largeFileThresholdBytes", "largeFileParallelism", "largeFileChunkBytes")} label={t("sftp.manager.split")} interactiveChildren>
          <span className="flex flex-wrap items-center gap-2">
            <IntegerSetting label={t("sftp.manager.largeFileThreshold")} value={settings.largeFileThresholdBytes}
              min={16} max={1024} scale={mebibyte} unit={t("sftp.manager.splitAfterThreshold")} widthClass="w-[80px]"
              onChange={(value) => onChange("largeFileThresholdBytes", value)} />
            <IntegerSetting label={t("sftp.manager.largeFileParallelism")} value={settings.largeFileParallelism}
              min={1} max={maxLargeFileParallelism} unit={t("sftp.manager.splitAfterParallelism")} widthClass="w-[60px]"
              onChange={(value) => onChange("largeFileParallelism", value)} />
            <IntegerSetting label={t("sftp.manager.largeFileChunk")} value={settings.largeFileChunkBytes}
              min={8} max={4096} scale={mebibyte} unit={t("sftp.manager.splitAfterChunk")} widthClass="w-[70px]"
              onChange={(value) => onChange("largeFileChunkBytes", value)} />
          </span>
        </SettingRow>
      </div>
    </PageSection>
    <PageSection heading={t("sftp.manager.exclusions")} hint={t("sftp.manager.exclusionsHint")}>
      <div><TransferExclusionSettings patterns={settings.excludePatterns} onChange={(patterns) => onChange("excludePatterns", patterns)} /></div>
    </PageSection>
  </div>;
}
