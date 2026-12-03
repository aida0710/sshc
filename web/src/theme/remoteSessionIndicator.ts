import type { SettingsPreset } from "../settings/settingsStore";

// RemoteSessionIndicator は、リモートセッションを選んでいる間、画面のまわりに出すものである。frame は画面の枠と
// 上の端のラベル、label はラベルだけ、none は何も出さない。none でも、サイドバーの［リモートセッション］の
// ボタンには接続名が出る。
export type RemoteSessionIndicator = "frame" | "label" | "none";

export const remoteSessionIndicators: readonly RemoteSessionIndicator[] = ["frame", "label", "none"];

// remoteSessionIndicatorOf は、プリセットが選んだ表示。選んでいなければ、枠とラベル。
export function remoteSessionIndicatorOf(preset: SettingsPreset): RemoteSessionIndicator {
  return preset.appearance?.remoteSessionIndicator ?? "frame";
}

// withRemoteSessionIndicator は、indicator を表示として持つプリセット。既定の枠とラベルは書かず、選んでいない
// プリセットと同じ形にする。
export function withRemoteSessionIndicator(preset: SettingsPreset, indicator: RemoteSessionIndicator): SettingsPreset {
  const appearance = { ...preset.appearance };
  delete appearance.remoteSessionIndicator;
  if (indicator !== "frame") appearance.remoteSessionIndicator = indicator;
  return { ...preset, appearance };
}
