import { SettingsLoadState } from "./SettingsLoadState";
import { useTranslate } from "../i18n/context";
import { isLocale, locales, localeLabelKeys } from "../i18n/locale";
import type { MessageKey } from "../i18n/messages";
import { CheckboxField, control, sizedControl } from "../ui/form";
import { formatDuration } from "../ui/format";
import { PageSection } from "../ui/page";
import { IntegerSetting } from "./IntegerSetting";
import { SessionLogSettings } from "./SessionLogSettings";
import { SettingRow } from "./SettingRow";
import { useSettingsDraft } from "./settingsDraftContext";
import { SettingsSection } from "./SettingsSection";
import type { GlobalSettings } from "./settingsStore";

const reconnectChoices: { value: string; label: MessageKey }[] = [
  { value: "", label: "terminal.reconnectDefault" },
  { value: "0", label: "terminal.reconnectNever" },
  { value: "1", label: "terminal.reconnectOnce" },
  { value: "2", label: "terminal.reconnectTwice" },
  { value: "3", label: "terminal.reconnectThrice" },
  { value: "5", label: "terminal.reconnectFive" },
];

const verbosityChoices: { value: string; label: MessageKey }[] = [
  { value: "0", label: "terminal.verbosityQuiet" },
  { value: "1", label: "terminal.verbosityBrief" },
  { value: "2", label: "terminal.verbosityDetailed" },
  { value: "3", label: "terminal.verbosityFull" },
];

const autoClearChoices = [0, 30, 300, 3600];
// Keep these bounds in step with the engine's persisted settings contract.
const maximumReconnectAttempts = 10;
// Checking the box chooses a useful bounded budget when no attempt count exists.
const defaultReconnectAttempts = 3;
// The background library's limit, in MiB (application.MinBackgroundCapacityMiB, MaxBackgroundCapacityMiB,
// DefaultBackgroundCapacityMiB).
const minimumBackgroundCapacity = 1;
const maximumBackgroundCapacity = 1024;
const defaultBackgroundCapacity = 16;
const mebibyte = 1 << 20;

// withoutEmpty drops the sections a change left empty, so the global settings hold only what was chosen.
function withoutEmpty(settings: GlobalSettings): GlobalSettings {
  return Object.fromEntries(Object.entries(settings).filter(([, value]) =>
    value !== undefined && value !== "" && !(typeof value === "object" && Object.keys(value).length === 0)));
}

// The global settings: the same on every machine, whichever preset it uses.
// ofRemote は、リモートセッションのエンジンの設定を出しているか。画面の言語はこのマシンのものなので、そこには出さない。
export function GeneralSettingsSection({ showHeading, ofRemote }: { showHeading: boolean; ofRemote: boolean }) {
  const t = useTranslate();
  const { document, editGlobal } = useSettingsDraft();
  const global = document?.global ?? {};
  const terminal = global.terminal ?? {};
  const transfers = global.fileTransfers ?? {};

  const change = (field: string, next: (settings: GlobalSettings) => GlobalSettings) =>
    editGlobal(field, (settings) => withoutEmpty(next(settings)));

  // 選ぶ欄の値を下書きに置く。既定の値（""、"0"、0）を選んだら、全体の設定から消す。行の戻すボタンも同じ形で使う。
  const setLanguage = (chosen: string) =>
    change("language", ({ language: _previous, ...settings }) => isLocale(chosen) ? { ...settings, language: chosen } : settings);
  const setReconnect = (chosen: string) => change("terminal.reconnect", (settings) => {
    const { reconnect: _previous, ...rest } = settings.terminal ?? {};
    return { ...settings, terminal: chosen === "" ? rest : { ...rest, reconnect: Number(chosen) } };
  });
  const setVerbosity = (chosen: string) => change("terminal.verbosity", (settings) => {
    const { verbosity: _previous, ...rest } = settings.terminal ?? {};
    return { ...settings, terminal: chosen === "0" ? rest : { ...rest, verbosity: Number(chosen) } };
  });
  const setClearAfter = (seconds: number) => change("fileTransfers.clearCompletedAfterSeconds", (settings) => {
    const { clearCompletedAfterSeconds: _previous, ...rest } = settings.fileTransfers ?? {};
    return { ...settings, fileTransfers: seconds === 0 ? rest : { ...rest, clearCompletedAfterSeconds: seconds } };
  });
  const setReconnectAttempts = (value: number) => change("fileTransfers.maxReconnectAttempts", (settings) => {
    const { maxReconnectAttempts: _previous, ...rest } = settings.fileTransfers ?? {};
    return { ...settings, fileTransfers: value === 0 ? rest : { ...rest, maxReconnectAttempts: value } };
  });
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
        <PageSection heading={t("settings.generalTerminalHeading")}>
          <div>
            <SettingRow setting="reconnect" label={t("terminal.reconnectLabel")} hint={t("terminal.reconnectHint")}
              reset={{ changed: terminal.reconnect !== undefined, onReset: () => setReconnect("") }}>
              <select className={control} value={terminal.reconnect === undefined ? "" : String(terminal.reconnect)}
                onChange={(event) => setReconnect(event.target.value)}>
                {reconnectChoices.map((choice) => <option key={choice.value} value={choice.value}>{t(choice.label)}</option>)}
              </select>
            </SettingRow>
            <SettingRow setting="connection-log" label={t("terminal.verbosityLabel")} hint={t("terminal.verbosityHint")}
              reset={{ changed: (terminal.verbosity ?? 0) !== 0, onReset: () => setVerbosity("0") }}>
              <select className={control} value={String(terminal.verbosity ?? 0)} onChange={(event) => setVerbosity(event.target.value)}>
                {verbosityChoices.map((choice) => <option key={choice.value} value={choice.value}>{t(choice.label)}</option>)}
              </select>
            </SettingRow>
            <SettingRow setting="osc52" label="OSC 52" hint={t("terminal.osc52SettingHint")} interactiveChildren>
              <CheckboxField label={t("settings.osc52Allow")} checked={terminal.osc52 ?? false} className="pt-1.5"
                onChange={(checked) => change("terminal.osc52", (settings) => {
                  const { osc52: _previous, ...rest } = settings.terminal ?? {};
                  return { ...settings, terminal: checked ? { ...rest, osc52: true } : rest };
                })} />
            </SettingRow>
          </div>
        </PageSection>
        <SessionLogSettings terminal={terminal} change={change} />
        <PageSection heading={t("settings.generalTransfersHeading")}>
          <div>
            <SettingRow setting="finished-transfers" label={t("sftp.manager.autoClear")}
              reset={{ changed: (transfers.clearCompletedAfterSeconds ?? 0) !== 0, onReset: () => setClearAfter(0) }}>
              <select aria-label={t("sftp.manager.autoClear")} className={sizedControl("w-40")}
                value={autoClearChoices.includes(transfers.clearCompletedAfterSeconds ?? 0) ? transfers.clearCompletedAfterSeconds ?? 0 : 0}
                onChange={(event) => setClearAfter(Number(event.target.value))}>
                {autoClearChoices.map((choice) => (
                  <option key={choice} value={choice}>
                    {choice === 0 ? t("sftp.manager.autoClearOff") : t("sftp.manager.autoClearAfter", { duration: formatDuration(choice, t) })}
                  </option>
                ))}
              </select>
            </SettingRow>
            <SettingRow setting="transfer-reconnect" label={t("sftp.manager.connectionLoss")} interactiveChildren>
              <CheckboxField label={t("sftp.manager.autoReconnect")} checked={transfers.autoReconnect ?? false} className="pt-1.5"
                onChange={(checked) => change("fileTransfers.autoReconnect", (settings) => {
                  const { autoReconnect: _previous, maxReconnectAttempts, ...rest } = settings.fileTransfers ?? {};
                  return {
                    ...settings,
                    fileTransfers: checked ? { ...rest, autoReconnect: true, maxReconnectAttempts: maxReconnectAttempts || defaultReconnectAttempts }
                      : { ...rest, ...(maxReconnectAttempts === undefined ? {} : { maxReconnectAttempts }) },
                  };
                })} />
            </SettingRow>
            <SettingRow setting="transfer-reconnect-limit" label={t("sftp.manager.maxReconnectAttempts")}
              reset={{ changed: (transfers.maxReconnectAttempts ?? 0) !== 0, onReset: () => setReconnectAttempts(0) }}>
              <IntegerSetting label={t("sftp.manager.maxReconnectAttempts")} value={transfers.maxReconnectAttempts ?? 0}
                min={0} max={maximumReconnectAttempts} unit={t("sftp.manager.reconnectUnit")} widthClass="w-[80px]"
                onChange={setReconnectAttempts} />
            </SettingRow>
          </div>
        </PageSection>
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
