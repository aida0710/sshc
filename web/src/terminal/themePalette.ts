// 画面のテーマに合わせて、ターミナルが使う配色を選ぶ決まり。

// followTheme は、ライトのテーマのあいだの配色として「テーマに合わせる」を選んだときの値。用意した配色の名前と重ならない。
export const followTheme = "theme";

// paletteForScheme は、画面のテーマ（scheme）で使う配色の名前。空なら、画面のテーマの色。lightPalette が空なら、
// テーマにかかわらず palette を使う。
export function paletteForScheme({ palette, lightPalette, scheme }: { palette: string; lightPalette: string; scheme: "light" | "dark" }): string {
  if (scheme !== "light" || lightPalette === "") return palette;
  return lightPalette === followTheme ? "" : lightPalette;
}
