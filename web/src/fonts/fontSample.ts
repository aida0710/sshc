import type { DownloadableFont } from "../api/fonts";

// フォントのカードに出す見本の文。見分けにくい字（I・l・1、O・0）と日本語を入れる。ダウンロードする前のフォントは、
// 同じ文の字の輪郭を描いた SVG（scripts/fonts/generate-font-samples.py）で見せるので、文を変えたら絵も作り直す。
export const fontSamples: Record<DownloadableFont["use"], string> = {
  terminal: "Il1 O0 {}[] 永あア",
  interface: "接続先の設定 web-I1 db-O0",
};

export function fontSampleImage(name: string): string {
  return `/font-samples/${name}.svg`;
}
