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

// useTerminalSettings は、画面のターミナルが使う設定である。表示と操作は、画面が読むプリセット（screenPreset.ts。
// このマシンのもの）から読む。再接続・接続のログ・OSC 52 は、選んでいる sshc エンジンの全体の設定から読み、
// それを読めていなくても、表示と操作はこのマシンのプリセットのままにする。上限と開始フォルダは、sshc エンジンが
// 自分で使うプリセットのものを当てる。
export function useTerminalSettings(): TerminalSettings {
  const engineGlobal = useSettings().document?.global ?? {};
  const screen = useScreenPreset();
  return terminalSettingsOf(screen, engineGlobal);
}
