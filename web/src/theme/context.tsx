import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { currentScreenPreset, isScreenPresetSettled, updateScreenPreset, useScreenPreset, useScreenPresetSettled } from "../settings/screenPreset";
import { applyTheme, copyTheme, defaultTheme, detectTheme, isTheme, resolveTheme, schemeOf, type ColorScheme, type ColorTheme, type Theme } from "./theme";

type ThemeState = {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  // resolved is the theme on screen; scheme is whether it is light or dark.
  resolved: ColorTheme;
  scheme: ColorScheme;
};

const ThemeContext = createContext<ThemeState | null>(null);

const darkQuery = "(prefers-color-scheme: dark)";

function systemPrefersDark(): boolean {
  if (typeof window.matchMedia !== "function") return false;
  return window.matchMedia(darkQuery).matches;
}

// ThemeProvider は、同期した設定が届くまでは写しておいたテーマで描き、届いたあとは画面が読むプリセット
// （screenPreset.ts）のテーマで描く。プリセットがテーマを選んでいないあいだは、画面に出ているテーマを残す。
// ロックを解除する前に選んだテーマや、設定を同期する前にこのブラウザに残したテーマを、既定で置き換えないため
// である。テストが initial を渡したときは、そのテーマのままにする。
export function ThemeProvider({ children, initial }: { children: ReactNode; initial?: Theme }) {
  const [theme, setThemeState] = useState<Theme>(() => initial ?? detectTheme());
  const [prefersDark, setPrefersDark] = useState<boolean>(() => systemPrefersDark());
  const settled = useScreenPresetSettled();
  const screenPreset = useScreenPreset();
  const chosen = screenPreset.appearance?.theme;
  const synced = isTheme(chosen) ? chosen : null;

  // drawnFor は、テーマを写したプリセットの id。リモートセッションを替えて、画面が読むプリセットが別のものになり、
  // それがテーマを選んでいなければ、前のプリセットのテーマを残さず、そのプリセットで前に描いたときのテーマ
  // （themesDrawn）で描く。初めて描くプリセットは既定のテーマで描く。このマシンが使うプリセットがテーマを選んで
  // いないとき、別のプリセットを選んだリモートセッションへ行って戻ると別のテーマになるのを避ける。
  // 起動してすぐの、画面が読むプリセットが決まる前（isScreenPresetSettled）のプリセットは、写さない。
  const presetId = settled ? screenPreset.id : null;
  const drawnFor = useRef<string | null>(null);
  const themesDrawn = useRef(new Map<string, Theme>());
  useEffect(() => {
    // 選んでいるリモートセッションは、この描画のあと、effect の前に替わることがある（useSettingsSync）。描画のときの
    // 値ではなく、今の値で確かめる。
    if (initial !== undefined || presetId === null || !isScreenPresetSettled() || currentScreenPreset().id !== presetId) return;
    const anotherPreset = drawnFor.current !== null && drawnFor.current !== presetId;
    drawnFor.current = presetId;
    const next = synced ?? (anotherPreset ? themesDrawn.current.get(presetId) ?? defaultTheme : null);
    if (next === null) return;
    setThemeState(next);
    copyTheme(next);
  }, [initial, presetId, synced]);
  // 上の effect が次のテーマを決めたあとの描画で、そのプリセットのテーマとして覚える。
  useEffect(() => {
    if (drawnFor.current !== null) themesDrawn.current.set(drawnFor.current, theme);
  }, [theme, presetId]);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(darkQuery);
    const update = () => setPrefersDark(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  const resolved = resolveTheme(theme, prefersDark);

  // A layout effect, so the theme is on <html> before any component's effect reads its colours from the
  // stylesheet (the terminal, Android's system bars). A child's effects run before its parent's, so a plain
  // effect here would come after theirs and they would read the previous theme.
  useLayoutEffect(() => {
    applyTheme(document.documentElement, resolved);
  }, [resolved]);

  const setTheme = useCallback((next: Theme) => {
    setThemeState(next);
    copyTheme(next);
    // A refused save leaves the theme on screen; the next read of the settings puts the synced one back.
    void updateScreenPreset((preset) => ({ ...preset, appearance: { ...preset.appearance, theme: next } })).catch(() => undefined);
  }, []);

  const value = useMemo<ThemeState>(
    () => ({ theme, setTheme, resolved, scheme: schemeOf(resolved) }),
    [theme, setTheme, resolved],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

const fallback: ThemeState = { theme: "dark", setTheme: () => undefined, resolved: "dark", scheme: "dark" };

export function useTheme(): ThemeState {
  return useContext(ThemeContext) ?? fallback;
}
