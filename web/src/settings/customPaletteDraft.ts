import { createContext, useContext } from "react";
import { customPaletteList } from "../terminal/customPalettes";
import type { TerminalPalette } from "../terminal/paletteColors";

// Settings > Terminal で編集しているユーザーが作った配色。作る・取り込む・色を変える・消すのは下書きに置き、
// ほかの設定と一緒に下の帯で保存する（CustomPaletteDraftProvider）。

export type CustomPaletteDraft = {
  // palettes は、編集している配色の一覧（編集していなければ保存してある一覧）。
  palettes: TerminalPalette[];
  change: (next: (palettes: TerminalPalette[]) => TerminalPalette[]) => void;
  // unavailable は、一覧を読んでいるか、保存しているか、読めなかったあいだ。
  unavailable: boolean;
};

export const CustomPaletteDraftContext = createContext<CustomPaletteDraft | null>(null);

// useEditedPalettes は、編集している配色の一覧。設定の画面の外では、保存してある一覧。
export function useEditedPalettes(): TerminalPalette[] {
  const saved = customPaletteList.useList();
  return useContext(CustomPaletteDraftContext)?.palettes ?? saved.presets;
}

export function useCustomPaletteDraft(): CustomPaletteDraft {
  const draft = useContext(CustomPaletteDraftContext);
  if (draft === null) throw new Error("useCustomPaletteDraft is used outside CustomPaletteDraftProvider");
  return draft;
}
