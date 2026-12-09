// ScreenTextArea は、ターミナルの枠の線の内側で、xterm.js が字を描く領域（桁×マスの幅、行×マスの高さ）の位置と大きさを、
// 枠の中の幅（left・width）と高さ（top・height）に対する比で表したものである。左と上は字の周りの余白で、右と下には
// 余白に加えて、スクロールバーの列と、マスで割り切れない余りが残る。
export type ScreenTextArea = { left: number; top: number; width: number; height: number };

// ScreenPreviewFit は、ターミナルの1画面の写し（ScreenPreviewImage）を枠に収める大きさである。scale は字を並べた
// 画面を縮める倍率、lineHeightPx は縮める前の行の高さ（行が無ければ null）、leftPx と topPx は字を並べる所の、枠の
// 線の内側の左上からの位置。
export type ScreenPreviewFit = { scale: number; lineHeightPx: number | null; leftPx: number; topPx: number };

// screenPreviewFit は、写しを枠に収める大きさを決める。area は、ターミナルの字の領域の比（ScreenTextArea）。枠は
// ターミナルの枠と同じ縦横の比なので、字を area と同じ比の所に並べれば、ターミナルと同じ所に同じ大きさで並ぶ。
// 字の幅を area の幅に、行を area の高さにちょうど収める。
export function screenPreviewFit({ frameWidth, frameHeight, screenWidth, rows, area }: {
  frameWidth: number;
  frameHeight: number;
  // screenWidth は、字を並べた画面の、縮める前の幅。
  screenWidth: number;
  rows: number;
  area: ScreenTextArea;
}): ScreenPreviewFit {
  const scale = (frameWidth * area.width) / screenWidth;
  return {
    scale,
    lineHeightPx: rows === 0 ? null : (frameHeight * area.height) / rows / scale,
    leftPx: frameWidth * area.left,
    topPx: frameHeight * area.top,
  };
}
