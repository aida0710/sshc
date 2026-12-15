import { useEffect, useSyncExternalStore } from "react";
import type { DownloadableFont } from "../api/fonts";
import { fontLibrary, type FontLibrarySnapshot } from "./fontLibrary";

function useSnapshot(): FontLibrarySnapshot {
  return useSyncExternalStore(fontLibrary.subscribe, fontLibrary.snapshot);
}

// useDownloadableFonts は、use の場所で選べるフォントの一覧。読み終えるまでは空。
export function useDownloadableFonts(use: DownloadableFont["use"]): readonly DownloadableFont[] {
  const { fonts } = useSnapshot();
  useEffect(() => { void fontLibrary.refresh().catch(() => undefined); }, []);
  return (fonts ?? []).filter((font) => font.use === use);
}

// useDownloadedFont は、フォント name を今すぐ描けるか。このマシンにあれば、読み込んで描けるようにする。name が空なら
// 何もしない。
export function useDownloadedFont(name: string): boolean {
  const { drawable } = useSnapshot();
  useEffect(() => {
    if (name !== "") void fontLibrary.prepare(name).catch(() => undefined);
  }, [name]);
  return drawable.has(name);
}
