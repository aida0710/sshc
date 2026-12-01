import type { ReactNode } from "react";
import { useTranslate } from "../i18n/context";
import { presetName } from "./PresetPicker";
import { chooseScreenPreset, useScreenPreset } from "./screenPreset";
import { standardPresetId, useThisMachineSettings } from "./settingsStore";

// useScreenPresetChoice は、この画面が読むプリセットを Settings の外で切り替える欄（Menu とサイドバー）に出す
// ものである: このマシンのプリセットの選択肢と、今読んでいるもの。選ぶとすぐ画面に効く。リモートセッションでは、
// その接続先で読むプリセットとして覚える。
export function useScreenPresetChoice(): { value: string; options: ReactNode; choose: (presetId: string) => void } {
  const t = useTranslate();
  const presets = useThisMachineSettings().document?.presets ?? [{ id: standardPresetId }];
  return {
    value: useScreenPreset().id,
    options: presets.map((preset) => <option key={preset.id} value={preset.id}>{presetName(preset, t("settings.presetStandard"))}</option>),
    // 書けなかったときは、欄が前の値のままで残る。
    choose: (presetId) => { void chooseScreenPreset(presetId).catch(() => undefined); },
  };
}
