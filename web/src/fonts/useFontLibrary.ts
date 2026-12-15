import { useEffect, useState, useSyncExternalStore } from "react";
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

// useFontListSettled は、フォントの一覧を読み終えたか。読めなかったときも true にする。フォントのカードは一覧を読むと
// 増えて、その下の行が動く。画面の中の位置を使う処理（検索から設定の行へ動かす）は、これを待つ。
export function useFontListSettled(): boolean {
  const { fonts } = useSnapshot();
  const [failed, setFailed] = useState(false);
  useEffect(() => { void fontLibrary.refresh().catch(() => setFailed(true)); }, []);
  return fonts !== null || failed;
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
