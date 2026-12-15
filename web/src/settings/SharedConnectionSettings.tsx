import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { CheckboxField, control } from "../ui/form";
import { SessionLogSettings } from "./SessionLogSettings";
import { SettingRow } from "./SettingRow";
import { SharedSettingsSection } from "./SharedSettingsSection";
import { useGlobalSettings } from "./useGlobalSettings";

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

// SharedConnectionSettings は、セッションの設定のうち、どのマシン・どのプリセットでも同じ値のもの: 切れたあとの再接続、
// 接続のログ、OSC 52、セッションのログ。
export function SharedConnectionSettings() {
  const t = useTranslate();
  const { global, change } = useGlobalSettings();
  const terminal = global.terminal ?? {};
  // 選ぶ欄の値を下書きに置く。既定の値（""、"0"）を選んだら、全体の設定から消す。行の戻すボタンも同じ形で使う。
  const setReconnect = (chosen: string) => change("terminal.reconnect", (settings) => {
    const { reconnect: _previous, ...rest } = settings.terminal ?? {};
    return { ...settings, terminal: chosen === "" ? rest : { ...rest, reconnect: Number(chosen) } };
  });
  const setVerbosity = (chosen: string) => change("terminal.verbosity", (settings) => {
    const { verbosity: _previous, ...rest } = settings.terminal ?? {};
    return { ...settings, terminal: chosen === "0" ? rest : { ...rest, verbosity: Number(chosen) } };
  });
  return (
    <>
      <SharedSettingsSection heading={t("settings.sharedConnectionHeading")}>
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
      </SharedSettingsSection>
      <SessionLogSettings terminal={terminal} change={change} />
    </>
  );
}
