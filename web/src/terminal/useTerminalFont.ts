import { useCallback, useRef, useSyncExternalStore } from "react";
import { fontLibrary } from "../fonts/fontLibrary";
import { useDownloadedFont } from "../fonts/useFontLibrary";
import { defaultStack, isDownloadedFontName } from "../ui/monospaceFonts";
import { chosenFont, terminalFontStack, type TerminalFontChoice } from "./terminalFontChoice";

// TerminalFontFace は、ターミナルが文字を描く大きさと太さである。
type TerminalFontFace = { size: number; weight: number; boldWeight: number };

// faceDescriptions は、ターミナルが描く4つの字形（ふつう・太字・斜体・太字の斜体）を、document.fonts に渡す書き方で
// 並べる。ふつうの字形を先頭に置く。
function faceDescriptions(stack: string, { size, weight, boldWeight }: TerminalFontFace): string[] {
  return ["normal", "italic"].flatMap((style) => [weight, boldWeight].map((drawnWeight) => `${style} ${drawnWeight} ${size}px ${stack}`));
}

// downloadedFontName は、選んだフォントが、ダウンロードして使うものならその名前。そうでなければ空。
function downloadedFontName(choice: TerminalFontChoice): string {
  return choice.family === "" && isDownloadedFontName(choice.name) ? choice.name : "";
}

// drawableFontStack は、いま組み立てるターミナルが描くフォントの並び（useTerminalFont が最初に返すもの）である。
export function drawableFontStack(choice: TerminalFontChoice, face: TerminalFontFace): string {
  const downloadedName = downloadedFontName(choice);
  if (!chosenFont(choice) || (downloadedName !== "" && !fontLibrary.snapshot().drawable.has(downloadedName))) return defaultStack;
  const stack = terminalFontStack(choice);
  return faceDescriptions(stack, face).every((description) => document.fonts.check(description)) ? stack : defaultStack;
}

// useTerminalFont は、ターミナルに渡すフォントの並び。選んだフォントを読み込むまでと、選んだフォントがこのマシンに無い
// あいだは、既定の並びを返す。
//
// 太字と斜体の字形も読み込んでから返す。ブラウザは字形のファイルを、初めて描くときに読み始める。WebGL の描き方は
// 描いた字の絵を使い続けるので、読み込む前に描いた太字と斜体は、代わりのフォントのまま残る。
export function useTerminalFont(choice: TerminalFontChoice, face: TerminalFontFace): string {
  const stack = terminalFontStack(choice);
  const downloadedName = downloadedFontName(choice);
  const drawable = useDownloadedFont(downloadedName);
  const missing = downloadedName !== "" && !drawable;
  // needed は、描く前に要る字形を1行に1つずつ並べた文字列である。effect と描画で見比べるので、配列にしない。
  const needed = chosenFont(choice) && !missing ? faceDescriptions(stack, face).join("\n") : "";
  const loaded = useRef("");
  const fontSet = document.fonts;

  const subscribe = useCallback((changed: () => void) => {
    if (needed === "" || fontSet === undefined) return () => undefined;
    let active = true;
    void Promise.allSettled(needed.split("\n").map((description) => fontSet.load(description))).then(([regular]) => {
      // 太字か斜体だけを読めないときは使う。ブラウザが、読めた字形を太くするか傾けて描く。
      if (!active || regular?.status !== "fulfilled") return;
      loaded.current = needed;
      changed();
    });
    return () => { active = false; };
  }, [needed, fontSet]);

  // check の答えは、load の Promise が知らせるより先に変わる。描画の中で直に読むと、React がその描画を捨てたときに、
  // フォントを xterm に渡す effect が済んだことになり、ターミナルは既定のフォントのまま残る。useSyncExternalStore は、
  // 答えが変わった描画を捨てない。
  const ready = useSyncExternalStore(subscribe, () => (
    needed !== "" && (fontSet === undefined || loaded.current === needed || needed.split("\n").every((description) => fontSet.check(description)))
  ));

  // xterm caches cell measurements. Applying an unloaded font leaves those
  // measurements on the fallback even after the browser draws the new glyphs.
  return ready ? stack : defaultStack;
}
