import { useTranslate } from "../i18n/context";
import { CheckboxField, sizedControl } from "../ui/form";
import { formatDuration } from "../ui/format";
import { IntegerSetting } from "./IntegerSetting";
import { SettingRow } from "./SettingRow";
import { SharedSettingsSection } from "./SharedSettingsSection";
import { useGlobalSettings } from "./useGlobalSettings";

const autoClearChoices = [0, 30, 300, 3600];
// Keep these bounds in step with the engine's persisted settings contract.
const maximumReconnectAttempts = 10;
// 自動で再開するのに上限が決まっていないときの上限。sshcエンジンの DefaultReconnectAttempts（internal/sftp）と
// 同じにする。
const defaultReconnectAttempts = 3;

// SharedTransferSettings は、転送の設定のうち、どのマシン・どのプリセットでも同じ値のもの: 完了した項目を消すまでの
// 時間と、通信が切れたあとの再開。
export function SharedTransferSettings() {
  const t = useTranslate();
  const { global, change } = useGlobalSettings();
  const transfers = global.fileTransfers ?? {};
  const autoReconnect = transfers.autoReconnect ?? false;
  // 自動で再開するあいだ、上限は 1 以上だけを受け付ける。0 では、オンなのに一度も再接続しない。
  const minimumReconnectAttempts = autoReconnect ? 1 : 0;
  const unsetReconnectAttempts = autoReconnect ? defaultReconnectAttempts : 0;
  const reconnectAttempts = transfers.maxReconnectAttempts || unsetReconnectAttempts;
  // 既定の値（0）を選んだら、全体の設定から消す。行の戻すボタンも同じ形で使う。
  const setClearAfter = (seconds: number) => change("fileTransfers.clearCompletedAfterSeconds", (settings) => {
    const { clearCompletedAfterSeconds: _previous, ...rest } = settings.fileTransfers ?? {};
    return { ...settings, fileTransfers: seconds === 0 ? rest : { ...rest, clearCompletedAfterSeconds: seconds } };
  });
  const setReconnectAttempts = (value: number) => change("fileTransfers.maxReconnectAttempts", (settings) => {
    const { maxReconnectAttempts: _previous, ...rest } = settings.fileTransfers ?? {};
    return { ...settings, fileTransfers: value === 0 ? rest : { ...rest, maxReconnectAttempts: value } };
  });
  return (
    <SharedSettingsSection heading={t("settings.sharedTransfersHeading")}>
      <SettingRow setting="finished-transfers" label={t("sftp.manager.autoClear")}
        reset={{ changed: (transfers.clearCompletedAfterSeconds ?? 0) !== 0, onReset: () => setClearAfter(0) }}>
        <select aria-label={t("sftp.manager.autoClear")} className={sizedControl("w-40 mobile-layout:w-full")}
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
        <CheckboxField label={t("sftp.manager.autoReconnect")} checked={autoReconnect} className="pt-1.5"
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
        reset={{ changed: reconnectAttempts !== unsetReconnectAttempts, onReset: () => setReconnectAttempts(unsetReconnectAttempts) }}>
        {/* オンとオフで受け付ける範囲が変わるので、欄を作り直す。断った 0 を残すと、オフにしたときに、使わない 0 を
            今の値として見せる。 */}
        <IntegerSetting key={minimumReconnectAttempts} label={t("sftp.manager.maxReconnectAttempts")} value={reconnectAttempts}
          min={minimumReconnectAttempts} max={maximumReconnectAttempts} unit={t("sftp.manager.reconnectUnit")} widthClass="w-[80px]"
          onChange={setReconnectAttempts} />
      </SettingRow>
    </SharedSettingsSection>
  );
}
