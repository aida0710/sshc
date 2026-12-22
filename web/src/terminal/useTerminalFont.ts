import { useCallback, useRef, useSyncExternalStore } from "react";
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
  const loadedDescription = useRef("");
  const fontSet = document.fonts;

  const subscribe = useCallback((changed: () => void) => {
    if (description === "" || fontSet === undefined) return () => undefined;
    let active = true;
    void fontSet.load(description).then(() => {
      if (!active) return;
      loadedDescription.current = description;
      changed();
    }).catch(() => undefined);
    return () => { active = false; };
  }, [description, fontSet]);

  // check の答えは、load の Promise が知らせるより先に変わる。描画の中で直に読むと、React がその描画を捨てたときに、
  // フォントを xterm に渡す effect が済んだことになり、ターミナルは既定のフォントのまま残る。useSyncExternalStore は、
  // 答えが変わった描画を捨てない。
  const ready = useSyncExternalStore(subscribe, () => (
    description !== "" && (fontSet === undefined || loadedDescription.current === description || fontSet.check(description))
  ));

  // xterm caches cell measurements. Applying an unloaded font leaves those
  // measurements on the fallback even after the browser draws the new glyphs.
  return ready ? stack : defaultStack;
}
