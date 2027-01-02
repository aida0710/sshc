import { wordingInEveryLanguage } from "../i18n/wordingInEveryLanguage";
import { namesOfOthers } from "../rules/duplicateNames";
import { standardPresetId, type SettingsPreset } from "./settingsStore";

// presetName は、画面に出すプリセットの名前である。標準のプリセットは自分の名前を持たないので、standardName を出す。
export function presetName(preset: SettingsPreset, standardName: string): string {
  return preset.id === standardPresetId ? standardName : preset.name ?? "";
}

// takenPresetNames は、presets のうち ownId のほかのプリセットが使っている名前を返す。標準のプリセットの名前は、どの言語の
// 画面のものも含む。ownId は、namesOfOthers と同じ。
export function takenPresetNames(presets: readonly SettingsPreset[], ownId: string | undefined): string[] {
  return [...wordingInEveryLanguage("settings.presetStandard"), ...namesOfOthers(presets, ownId)];
}
