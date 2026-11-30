import type { components } from "../api/schema";
import { useScreenPreset } from "./screenPreset";
import { useSettings, type GlobalSettings, type SettingsPreset } from "./settingsStore";

// The embedded terminal's settings as a terminal applies them: the preset's (how it looks and behaves, the
// limits, where a local shell starts) with the global ones (reconnects, the connection log, OSC 52).

export type PresetTerminalSettings = components["schemas"]["EmbeddedTerminal"];
export type GlobalTerminalSettings = components["schemas"]["GlobalTerminalSettings"];
export type TerminalSettings = PresetTerminalSettings & GlobalTerminalSettings;

// terminalSettingsOf is the terminal settings of preset together with the global ones.
function terminalSettingsOf(preset: SettingsPreset, global: GlobalSettings): TerminalSettings {
  return { ...preset.terminal, ...global.terminal };
}

// useTerminalSettings は、画面のターミナルが使う設定で、画面が読むプリセット（screenPreset.ts）のものである。
// 上限と開始フォルダは、sshc エンジンが自分で使うプリセットのものを当てる。
export function useTerminalSettings(): TerminalSettings {
  const document = useSettings().document;
  const screen = useScreenPreset();
  return document === null ? {} : terminalSettingsOf(screen, document.global);
}
