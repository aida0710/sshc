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

// スマホを縦に持ったときの、ターミナルの字の周りの余白（index.css の [data-terminal-host] > .xterm の 0.5rem）の、
// ターミナルの枠の中の幅に対する比に近い値。
const fallbackPreviewInset = 8 / 372;

// Box は、全体表示の枠の左上から測った、要素の位置と大きさ（px）である。
export type Box = { left: number; top: number; width: number; height: number };

// TerminalFrame は、ターミナルの枠の位置と大きさに、ターミナルが字の周りに置く余白の、枠の中の幅に対する比（inset）を
// 添えたものである。縮小画面は、この比の余白を置いて、ターミナルと同じ所に行を並べる。
export type TerminalFrame = Box & { inset: number };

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

// previewInset は、タイルの縮小画面に置く余白の比である。枠が分からなければ、スマホの縦の画面のターミナルに近い比にする。
export function previewInset(origin: TerminalFrame | null): number {
  return origin === null ? fallbackPreviewInset : origin.inset;
}
