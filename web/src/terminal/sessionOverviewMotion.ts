import type { ScreenTextArea } from "./screenPreviewFit";

// セッションの全体表示（SessionOverview）の、開く・閉じる・選ぶときの動きの形を決める。
//
// "zoom": 開くと、出ていたターミナルの画面が自分のタイルへ縮み、ほかのタイルが現れる。タイルを選ぶと、その
//   縮小画面がターミナルの枠いっぱいに広がる。閉じると、出ていたセッションのタイルが広がって戻る。
// "fade": どれも短いフェードだけにする。ユーザーは 2026-11-09 に、スマホの画面の切り替えを「短いフェードだけ」と
//   決めている。広がる動きが合わなければ、ここを "fade" に替えれば、ほかを変えずにその形に戻る。
export type SessionOverviewMotion = "zoom" | "fade";

export const sessionOverviewMotion: SessionOverviewMotion = "zoom";

// スマホを縦に持ったときの、キーバーと入力欄を除いたターミナルの枠の比に近い値。
const fallbackPreviewAspect = 3 / 4;

// スマホを縦に持ったときの、ターミナルの字の領域に近い値。幅 372px・高さ 496px（fallbackPreviewAspect）の枠に、
// 字の周りの余白（index.css の [data-terminal-host] > .xterm の 0.5rem）を置いた内側。
const fallbackTextArea: ScreenTextArea = { left: 8 / 372, top: 8 / 496, width: 1 - 16 / 372, height: 1 - 16 / 496 };

// Box は、全体表示の枠の左上から測った、要素の位置と大きさ（px）である。
export type Box = { left: number; top: number; width: number; height: number };

// TerminalFrame は、ターミナルの枠の位置と大きさに、xterm.js が字を描く領域の比（text）を添えたものである。縮小画面は、
// この比の所に字を並べ、ターミナルと同じ所に同じ大きさで行を並べる。ターミナルがまだ組み立てられていなければ null。
export type TerminalFrame = Box & { text: ScreenTextArea | null };

// boxWithin は、画面の上の矩形を、frame の左上から測った位置にする。
export function boxWithin(rect: DOMRectReadOnly, frame: DOMRectReadOnly): Box {
  return { left: rect.left - frame.left, top: rect.top - frame.top, width: rect.width, height: rect.height };
}

// flightTransform は、from の位置と大きさに置いた要素を、to に重ねる transform である。原点は左上（0 0）とする。
// 縦と横の倍率を別に持つ。開いたあとにキーボードが閉じてターミナルの枠の形が変わっても、着く所を外さないため。
export function flightTransform(from: Box, to: Box): string {
  const scaleX = from.width === 0 ? 1 : to.width / from.width;
  const scaleY = from.height === 0 ? 1 : to.height / from.height;
  return `translate(${to.left - from.left}px, ${to.top - from.top}px) scale(${scaleX}, ${scaleY})`;
}

// previewAspect は、タイルの縮小画面の縦横の比（幅 ÷ 高さ）である。ターミナルの枠と同じ比にして、縮めても
// 広げても字の形が変わらないようにする。枠が分からなければ、スマホの縦の画面のターミナルに近い比にする。
export function previewAspect(origin: Box | null): number {
  if (origin === null || origin.width <= 0 || origin.height <= 0) return fallbackPreviewAspect;
  return origin.width / origin.height;
}

// previewTextArea は、タイルの縮小画面で字を並べる所の比である。出ていたターミナルの字の領域と同じにする。ほかの
// セッションのターミナルも同じ枠に収めて桁と行を決めるので、字の大きさが同じなら同じ領域になり、違っても差は1マスに
// 満たない。ターミナルが分からなければ、スマホの縦の画面のターミナルに近い比にする。
export function previewTextArea(origin: TerminalFrame | null): ScreenTextArea {
  return origin?.text ?? fallbackTextArea;
}
