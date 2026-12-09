import { updateScreenPreset } from "../settings/screenPreset";
import type { SettingsPreset } from "../settings/settingsStore";

function withFontSize(preset: SettingsPreset, size: number): SettingsPreset {
  return { ...preset, terminal: { ...preset.terminal, fontSize: size } };
}

// saveFontSizeAsDefault は、ターミナルで一時的に変えた大きさを、この画面が読むプリセットのフォントサイズにする。
// 設定の画面と同じ店（settingsStore.ts）を通るので、同じ API に、読んだ設定を元にした変更として送る。失敗は
// 呼び手が知らせるので、捨てずに返す。
export function saveFontSizeAsDefault(size: number): Promise<void> {
  return updateScreenPreset((preset) => withFontSize(preset, size));
}
