import { paletteForScheme } from "../terminal/themePalette";
import { useTheme } from "../theme/context";

// usePaletteOnScreen は、選んだ配色（palette）とライト用の配色（lightPalette）のうち、いまの画面のテーマで使うほうの
// 名前。空なら、画面のテーマの色。
export function usePaletteOnScreen({ palette, lightPalette }: { palette: string; lightPalette: string }): string {
  const { scheme } = useTheme();
  return paletteForScheme({ palette, lightPalette, scheme });
}
