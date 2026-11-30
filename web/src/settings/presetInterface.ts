import { currentScreenPreset, screenPresetOf, useScreenPreset } from "./screenPreset";
import { currentChosenScreenPresets } from "./remoteSessionScreenPresets";
import { currentShownRunTarget, updatePreset, useSettings, type InterfaceSettings, type SettingsDocument, type SettingsPreset } from "./settingsStore";

// プリセットのうち、画面だけが読む設定（InterfaceSettings）。ターミナルがタッチをどう扱うか、通知音、画面を
// 消さないか、ショートカットのプリセットなどで、sshc エンジンは読まない。欄の幅と Home の表示形式はブラウザに
// 置く（browserStorageKeys.ts）。プリセットの id を渡さないときは、画面が読むプリセット（screenPreset.ts）の
// ものを読み書きする。

// presetOf は presetId のプリセット。presetId が無ければ、画面が読むプリセット。
function presetOf(document: SettingsDocument | null, presetId?: string): SettingsPreset | undefined {
  return presetId === undefined
    ? screenPresetOf({ shown: document, runTarget: currentShownRunTarget(), chosen: currentChosenScreenPresets() })
    : document?.presets.find((preset) => preset.id === presetId);
}

export function presetInterfaceOf(document: SettingsDocument | null, presetId?: string): InterfaceSettings {
  return presetOf(document, presetId)?.interface ?? {};
}

export function usePresetInterface(presetId?: string): InterfaceSettings {
  const screen = useScreenPreset();
  return presetInterfaceOf(useSettings().document, presetId ?? screen.id);
}

// InterfaceChange is the screen's settings after a change; undefined removes a setting.
export type InterfaceChange = { [Key in keyof InterfaceSettings]?: InterfaceSettings[Key] | undefined };

// withInterface is preset with the screen's settings changed. A setting left at its default is removed rather than
// written, so a preset holds only what was chosen.
export function withInterface(preset: SettingsPreset, change: (settings: InterfaceSettings) => InterfaceChange): SettingsPreset {
  const next = Object.fromEntries(
    Object.entries(change({ ...preset.interface })).filter(([, value]) => value !== undefined && value !== false && value !== ""),
  ) as InterfaceSettings;
  const { interface: _previous, ...rest } = preset;
  return Object.keys(next).length === 0 ? rest : { ...rest, interface: next };
}

// updatePresetInterface changes the screen's settings of a preset and saves them at once, for the controls outside
// the settings pages (a terminal's "…").
export function updatePresetInterface(change: (settings: InterfaceSettings) => InterfaceChange, presetId?: string): Promise<void> {
  return updatePreset(presetId ?? currentScreenPreset().id, (preset) => withInterface(preset, change));
}
