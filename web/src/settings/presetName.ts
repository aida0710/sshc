import { standardPresetId, type SettingsPreset } from "./settingsStore";

// presetName は、画面に出すプリセットの名前である。標準のプリセットは自分の名前を持たないので、standardName を出す。
export function presetName(preset: SettingsPreset, standardName: string): string {
  return preset.id === standardPresetId ? standardName : preset.name ?? "";
}
