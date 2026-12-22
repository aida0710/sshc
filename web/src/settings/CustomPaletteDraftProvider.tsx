import { useState, type ReactNode } from "react";
import { useTranslate } from "../i18n/context";
import { customPaletteList } from "../terminal/customPalettes";
import { sameContents } from "../ui/jsonContents";
import { CustomPaletteDraftContext } from "./customPaletteDraft";
import { withPaletteEdit, type PaletteEdit } from "./paletteEdit";
import { useDraftPart } from "./settingsDraftContext";

// CustomPaletteDraftProvider は、ユーザーが作った配色の下書きを持ち、設定の下書きの1つとして保存する。
export function CustomPaletteDraftProvider({ children }: { children: ReactNode }) {
  const t = useTranslate();
  const saved = customPaletteList.useList();
  // edit は、保存していない変更。保存してある一覧のままなら null。
  const [edit, setEdit] = useState<PaletteEdit | null>(null);
  const palettes = withPaletteEdit(saved.presets, edit);
  useDraftPart({
    dirty: !sameContents(palettes, saved.presets),
    save: async () => {
      // 名前を消したまま保存した配色は、sshc エンジンが断るので、決まった名前にする。
      await customPaletteList.replace(palettes.map((palette) => palette.name.trim() === "" ? { ...palette, name: t("terminal.customPaletteUntitled") } : palette));
      // 保存しているあいだに変えたものは、まだ保存していないので残す。
      setEdit((current) => current === edit ? null : current);
    },
    discard: () => setEdit(null),
  });
  return (
    <CustomPaletteDraftContext.Provider value={{
      palettes,
      change: (next) => setEdit((current) => ({ before: saved.presets, after: next(withPaletteEdit(saved.presets, current)) })),
      unavailable: saved.loading || saved.busy || saved.error,
    }}>
      {children}
    </CustomPaletteDraftContext.Provider>
  );
}
