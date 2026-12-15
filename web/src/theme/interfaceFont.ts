import { useEffect } from "react";
import { downloadedFontFamily, isFontName } from "../fonts/downloadedFontFamily";
import { useDownloadedFont } from "../fonts/useFontLibrary";
import { useScreenPreset } from "../settings/screenPreset";
import type { SettingsPreset } from "../settings/settingsStore";

// chosenFontVariable は、画面のフォントの並び（index.css の --app-font-family）の先頭に入る、選んだフォント。
const chosenFontVariable = "--app-chosen-font";

// interfaceFontOf は、プリセットが選んだ画面のフォントの名前。空はシステムのフォント。
export function interfaceFontOf(preset: SettingsPreset): string {
  const font = preset.appearance?.font ?? "";
  return isFontName(font) ? font : "";
}

// withInterfaceFont は、font を画面のフォントとして持つプリセット。システムのフォントは書かず、選んでいない
// プリセットと同じ形にする。
export function withInterfaceFont(preset: SettingsPreset, font: string): SettingsPreset {
  const appearance = { ...preset.appearance };
  delete appearance.font;
  if (font !== "") appearance.font = font;
  return { ...preset, appearance };
}

// useInterfaceFont は、画面の字を、画面が読むプリセット（screenPreset.ts）のフォントで描く。読み込み終えるまでと、
// フォントがこのマシンに無いあいだは、システムのフォントで描く。
export function useInterfaceFont(): void {
  const font = interfaceFontOf(useScreenPreset());
  const drawable = useDownloadedFont(font);
  useEffect(() => {
    const { style } = document.documentElement;
    if (font === "" || !drawable) style.removeProperty(chosenFontVariable);
    else style.setProperty(chosenFontVariable, `"${downloadedFontFamily(font)}"`);
  }, [font, drawable]);
}
