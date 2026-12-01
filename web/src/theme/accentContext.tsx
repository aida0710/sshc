import { createContext, useContext, useEffect, useMemo, type ReactNode } from "react";
import { useScreenPreset } from "../settings/screenPreset";
import { useThisMachineSettings, type SettingsPreset } from "../settings/settingsStore";
import { applyAccent, defaultAccentChoice, isAccent, type AccentChoice } from "./accent";
import { isAccentColor } from "./accentColor";

const AccentContext = createContext<AccentChoice | null>(null);

// accentChoiceOf reads the one accent a preset keeps: a preset colour's name or a colour of one's own.
export function accentChoiceOf(preset: SettingsPreset): AccentChoice {
  const accent = preset.appearance?.accent;
  if (isAccentColor(accent)) return { accent: defaultAccentChoice.accent, customColor: accent };
  return { accent: isAccent(accent) ? accent : defaultAccentChoice.accent, customColor: null };
}

// AccentProvider は、<html data-accent> を画面が読むプリセット（screenPreset.ts）のさし色に保つ。テーマは
// ThemeProvider が同じことをする。
// Before the settings arrive (lock screen, first paint) the default accent shows.
export function AccentProvider({ children }: { children: ReactNode }) {
  const settings = useThisMachineSettings();
  const screen = useScreenPreset();
  const choice = useMemo(
    () => settings.document === null ? defaultAccentChoice : accentChoiceOf(screen),
    [settings.document, screen],
  );

  useEffect(() => {
    applyAccent(document.documentElement, choice);
  }, [choice]);

  return <AccentContext.Provider value={choice}>{children}</AccentContext.Provider>;
}

export function useAccent(): AccentChoice {
  return useContext(AccentContext) ?? defaultAccentChoice;
}

// withAccent is preset keeping the accent chosen: a colour of one's own when there is one, or the preset colour.
export function withAccent(preset: SettingsPreset, choice: AccentChoice): SettingsPreset {
  return { ...preset, appearance: { ...preset.appearance, accent: choice.customColor ?? choice.accent } };
}
