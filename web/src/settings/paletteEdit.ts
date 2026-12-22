import type { TerminalPalette } from "../terminal/paletteColors";
import { sameContents } from "../ui/jsonContents";

// PaletteEdit は、ユーザーが作った配色の一覧の、保存していない変更。before は変える前に保存してあった一覧、after は
// 変えたあとの一覧である。
export type PaletteEdit = { before: readonly TerminalPalette[]; after: readonly TerminalPalette[] };

// withPaletteEdit は、いま保存してある一覧 saved に、edit で変えた配色だけを当てる。編集しているあいだに、ほかの
// ブラウザやマシンが足した・消した・変えた配色は、手を付けていなければそのままにする。
export function withPaletteEdit(saved: readonly TerminalPalette[], edit: PaletteEdit | null): TerminalPalette[] {
  if (edit === null) return [...saved];
  const paletteIn = (palettes: readonly TerminalPalette[], id: string) => palettes.find((palette) => palette.id === id);
  const touched = edit.after.filter((palette) => !sameContents(palette, paletteIn(edit.before, palette.id)));
  const deleted = edit.before.filter((palette) => paletteIn(edit.after, palette.id) === undefined);
  const kept = saved.filter((palette) => paletteIn(deleted, palette.id) === undefined);
  return [
    ...kept.map((palette) => paletteIn(touched, palette.id) ?? palette),
    ...touched.filter((palette) => paletteIn(kept, palette.id) === undefined),
  ];
}
