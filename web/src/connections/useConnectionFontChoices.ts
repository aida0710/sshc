import { useDownloadableFonts } from "../fonts/useFontLibrary";
import { fonts, isDownloadedFontName } from "../ui/monospaceFonts";

// useConnectionFontChoices は、接続ごとに選べるフォント。同梱しているものと、このマシンにダウンロードしたものを並べる。
// 接続の設定はマシンをまたいで届くので、選んであるフォント（chosen）は、このマシンに無くても残す。
export function useConnectionFontChoices(chosen: string): readonly { name: string; label: string }[] {
  const downloadable = useDownloadableFonts("terminal");
  const offered = downloadable.filter((font) => font.status === "downloaded" || font.name === chosen);
  const unlisted = isDownloadedFontName(chosen) && !offered.some((font) => font.name === chosen);
  return [...fonts, ...offered, ...(unlisted ? [{ name: chosen, label: chosen }] : [])];
}
