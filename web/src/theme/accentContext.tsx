import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { currentScreenPreset, isScreenPresetSettled, useScreenPreset, useScreenPresetSettled } from "../settings/screenPreset";
import type { SettingsPreset } from "../settings/settingsStore";
import { accentChoiceFrom, applyAccent, copiedAccent, copyAccent, defaultAccentChoice, storedAccent, type AccentChoice } from "./accent";

const AccentContext = createContext<AccentChoice | null>(null);

// accentChoiceOf reads the one accent a preset keeps: a preset colour's name or a colour of one's own.
export function accentChoiceOf(preset: SettingsPreset): AccentChoice {
  return accentChoiceFrom(preset.appearance?.accent);
}

// AccentProvider は、<html data-accent> を画面が読むプリセット（screenPreset.ts）のさし色に保つ。テーマは
// ThemeProvider が同じことをする。設定を読めないあいだ（起動してすぐ、ロック画面）は、最後に読んださし色のままにする。
export function AccentProvider({ children }: { children: ReactNode }) {
  const settled = useScreenPresetSettled();
  const accent = useScreenPreset().appearance?.accent;
  const [shown, setShown] = useState(copiedAccent);

  useEffect(() => {
    // 画面が読むプリセットは、この描画のあと、effect の前に替わることがある。描画のときの値ではなく、今の値で確かめる。
    if (!settled || !isScreenPresetSettled() || currentScreenPreset().appearance?.accent !== accent) return;
    const chosen = accentChoiceFrom(accent);
    setShown(chosen);
    copyAccent(chosen);
  }, [settled, accent]);

  useEffect(() => {
    applyAccent(document.documentElement, shown);
  }, [shown]);

  return <AccentContext.Provider value={shown}>{children}</AccentContext.Provider>;
}

export function useAccent(): AccentChoice {
  return useContext(AccentContext) ?? defaultAccentChoice;
}

// withAccent is preset keeping the accent chosen: a colour of one's own when there is one, or the preset colour.
export function withAccent(preset: SettingsPreset, choice: AccentChoice): SettingsPreset {
  return { ...preset, appearance: { ...preset.appearance, accent: storedAccent(choice) } };
}
