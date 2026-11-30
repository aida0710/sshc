import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { updateScreenPreset, useScreenPreset } from "../settings/screenPreset";
import { useSettings } from "../settings/settingsStore";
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
  const settingsDocument = useSettings().document;
  const chosen = useScreenPreset().appearance?.theme;
  const synced = isTheme(chosen) ? chosen : null;

  // drawnFor は、テーマを写した設定のエンジン（machineId）。リモートセッションを替えた先の設定がテーマを選んで
  // いなければ、前のエンジンのテーマを残さず、そのエンジンを前に描いたときのテーマ（themesDrawn）で描く。初めて描く
  // エンジンは既定のテーマで描く。このマシンがテーマを選んでいないとき、リモートセッションへ行って戻ると別のテーマに
  // なるのを避ける。
  const machineId = settingsDocument?.machineId ?? null;
  const drawnFor = useRef<string | null>(null);
  const themesDrawn = useRef(new Map<string, Theme>());
  useEffect(() => {
    if (initial !== undefined || machineId === null) return;
    const anotherEngine = drawnFor.current !== null && drawnFor.current !== machineId;
    drawnFor.current = machineId;
    const next = synced ?? (anotherEngine ? themesDrawn.current.get(machineId) ?? defaultTheme : null);
    if (next === null) return;
    setThemeState(next);
    copyTheme(next);
  }, [initial, machineId, synced]);
  // 上の effect が次のテーマを決めたあとの描画で、そのエンジンのテーマとして覚える。
  useEffect(() => {
    if (drawnFor.current !== null) themesDrawn.current.set(drawnFor.current, theme);
  }, [theme, machineId]);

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
