// ScreenPreviewFit は、ターミナルの1画面の写し（ScreenPreviewImage）を枠に収める大きさである。scale は字を並べた
// 画面を縮める倍率、lineHeightPx は縮める前の行の高さ（行が無ければ null）、paddingPx は枠の内側に置く余白。
export type ScreenPreviewFit = { scale: number; lineHeightPx: number | null; paddingPx: number };

// screenPreviewFit は、写しを枠に収める大きさを決める。inset は、ターミナルが字の周りに置く余白の、ターミナルの枠の
// 中の幅に対する比（sessionOverviewMotion の TerminalFrame）。枠はターミナルの枠と同じ縦横の比なので、余白は幅から
// 決めた1つの値を上下左右に置けば、ターミナルと同じ比になる。行は、余白の内側の高さにちょうど収まるように並べる。
export function screenPreviewFit({ frameWidth, frameHeight, screenWidth, rows, inset }: {
  frameWidth: number;
  frameHeight: number;
  // screenWidth は、字を並べた画面の、縮める前の幅。
  screenWidth: number;
  rows: number;
  inset: number;
}): ScreenPreviewFit {
  const paddingPx = frameWidth * inset;
  const scale = (frameWidth - 2 * paddingPx) / screenWidth;
  return { scale, lineHeightPx: rows === 0 ? null : (frameHeight - 2 * paddingPx) / rows / scale, paddingPx };
}
