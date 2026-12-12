import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { customPaletteOf, paletteAttributes } from "../terminal/customPalettes";
import { shownPaletteColors, type PaletteColors, type TerminalPalette } from "../terminal/paletteColors";
import { useTheme } from "../theme/context";
import { themeAttributes } from "../theme/theme";

type ProbeProps = { ref: RefObject<HTMLSpanElement | null>; hidden: true; style: CSSProperties; "data-term-palette"?: string } & ReturnType<typeof themeAttributes>;

// useShownPaletteColors は、配色 name の 20 の色。自作の配色は、その色をそのまま返す。用意した配色と画面のテーマの
// 色は index.css が決めるので、probe を付けた見えない要素から読む。読むまで（最初の描画）は null。
//
// probe には画面のテーマの属性も付ける。テーマを変えたとき、<html> の属性が替わるのを待たずに新しいテーマの色を読むため。
export function useShownPaletteColors(name: string, custom: readonly TerminalPalette[]): { colors: PaletteColors | null; probe: ProbeProps } {
  const ref = useRef<HTMLSpanElement>(null);
  const { resolved } = useTheme();
  const made = customPaletteOf(custom, name);
  const attributes = paletteAttributes(name, custom);
  // read は、読んだ色と、読んだときの配色とテーマ。配色かテーマが替われば読み直す。
  const [read, setRead] = useState<{ name: string; theme: string; colors: PaletteColors } | null>(null);
  const isMade = made !== undefined;
  useLayoutEffect(() => {
    if (isMade || ref.current === null) return;
    setRead({ name, theme: resolved, colors: shownPaletteColors(ref.current) });
  }, [name, resolved, isMade]);
  const probe: ProbeProps = {
    ref,
    hidden: true,
    ...themeAttributes(resolved),
    ...(attributes["data-term-palette"] === undefined ? {} : { "data-term-palette": attributes["data-term-palette"] }),
    style: attributes.style,
  };
  if (made !== undefined) return { colors: made.colors, probe };
  return { colors: read !== null && read.name === name && read.theme === resolved ? read.colors : null, probe };
}
