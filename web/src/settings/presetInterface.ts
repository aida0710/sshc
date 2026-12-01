import { currentScreenPreset, updateScreenPreset, useScreenPreset } from "./screenPreset";
import { updateThisMachinePreset, type InterfaceSettings, type SettingsDocument, type SettingsPreset } from "./settingsStore";

// プリセットのうち、画面だけが読む設定（InterfaceSettings）。ターミナルがタッチをどう扱うか、通知音、画面を
// 消さないか、ショートカットのプリセットなどで、sshc エンジンは読まない。欄の幅と Home の表示形式はブラウザに
// 置く（browserStorageKeys.ts）。画面は、画面が読むプリセット（screenPreset.ts。このマシンのもの）から読み書き
// する。Settings のページは、編集しているプリセット（presetId）のものを読み書きする。

// presetInterfaceOf は、document の presetId のプリセットの、画面だけが読む設定である。
export function presetInterfaceOf(document: SettingsDocument | null, presetId: string): InterfaceSettings {
  return document?.presets.find((preset) => preset.id === presetId)?.interface ?? {};
}

// useScreenInterface は、この画面が読む、画面だけが読む設定である。
export function useScreenInterface(): InterfaceSettings {
  return useScreenPreset().interface ?? {};
}

// currentScreenInterface は、React の外で読む useScreenInterface である。
export function currentScreenInterface(): InterfaceSettings {
  return currentScreenPreset().interface ?? {};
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

// updateScreenInterface は、この画面が読む、画面だけが読む設定を変えてすぐ保存する。Settings の外の操作
// （ターミナルの［…］）が使う。
export function updateScreenInterface(change: (settings: InterfaceSettings) => InterfaceChange): Promise<void> {
  return updateScreenPreset((preset) => withInterface(preset, change));
}

// updatePresetInterface は、Settings のページが編集しているプリセット（presetId）の、画面だけが読む設定を変えて
// すぐ保存する。
export function updatePresetInterface(change: (settings: InterfaceSettings) => InterfaceChange, presetId: string): Promise<void> {
  return updateThisMachinePreset(presetId, (preset) => withInterface(preset, change));
}
