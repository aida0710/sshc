import { useEffect, useState } from "react";
import { useDownloadedFont } from "../fonts/useFontLibrary";
import { defaultStack, isDownloadedFontName } from "../ui/monospaceFonts";
import { chosenFont, terminalFontStack, type TerminalFontChoice } from "./terminalFontChoice";

// useTerminalFont は、ターミナルに渡すフォントの並び。選んだフォントを読み込むまでと、選んだフォントがこのマシンに無い
// あいだは、既定の並びを返す。
export function useTerminalFont(choice: TerminalFontChoice, fontSize: number): string {
  const stack = terminalFontStack(choice);
  const downloadedName = choice.family === "" && isDownloadedFontName(choice.name) ? choice.name : "";
  const drawable = useDownloadedFont(downloadedName);
  const missing = downloadedName !== "" && !drawable;
  const description = chosenFont(choice) && !missing ? `${fontSize}px ${stack}` : "";
  const [loadedDescription, setLoadedDescription] = useState("");
  const fontSet = document.fonts;

  useEffect(() => {
    if (description === "" || fontSet === undefined) return;
    let active = true;
    void fontSet.load(description).then(() => {
      if (active) setLoadedDescription(description);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [description, fontSet]);

  if (description === "") return defaultStack;
  // xterm caches cell measurements. Applying an unloaded font leaves those
  // measurements on the fallback even after the browser draws the new glyphs.
  const ready = fontSet === undefined || loadedDescription === description || fontSet.check(description);
  return ready ? stack : defaultStack;
}
