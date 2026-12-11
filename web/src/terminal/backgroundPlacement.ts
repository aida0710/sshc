import type { CSSProperties } from "react";

// 背景画像の置き方（大きさと並べ方）と寄せる位置を、index.css の [data-term-background] が読む CSS の変数に直す。

export const backgroundFits = ["cover", "contain", "stretch", "original", "tile"] as const;
export type BackgroundFit = (typeof backgroundFits)[number];

export const backgroundPositions = ["center", "top-left", "top", "top-right", "left", "right", "bottom-left", "bottom", "bottom-right"] as const;
export type BackgroundPosition = (typeof backgroundPositions)[number];

const sizes: Record<BackgroundFit, string> = {
  cover: "cover",
  contain: "contain",
  stretch: "100% 100%",
  original: "auto",
  tile: "auto",
};

const positions: Record<BackgroundPosition, string> = {
  "center": "center",
  "top-left": "left top",
  "top": "center top",
  "top-right": "right top",
  "left": "left center",
  "right": "right center",
  "bottom-left": "left bottom",
  "bottom": "center bottom",
  "bottom-right": "right bottom",
};

// positionMatters は、その置き方で、寄せる位置が見た目を変えるか。縦横を合わせて伸ばすと、どこにも寄らない。
export function positionMatters(fit: BackgroundFit): boolean {
  return fit !== "stretch";
}

export function backgroundPlacementStyle({ backgroundFit, backgroundPosition }: { backgroundFit: BackgroundFit; backgroundPosition: BackgroundPosition }): CSSProperties {
  return {
    "--ui-term-image-size": sizes[backgroundFit],
    "--ui-term-image-position": positions[backgroundPosition],
    "--ui-term-image-repeat": backgroundFit === "tile" ? "repeat" : "no-repeat",
  } as CSSProperties;
}
