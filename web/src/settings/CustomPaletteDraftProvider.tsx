import { useState, type ReactNode } from "react";
import { useTranslate } from "../i18n/context";
import { customPaletteList } from "../terminal/customPalettes";
import type { TerminalPalette } from "../terminal/paletteColors";
import { sameContents } from "../ui/jsonContents";
import { CustomPaletteDraftContext } from "./customPaletteDraft";
import { useDraftPart } from "./settingsDraftContext";

// CustomPaletteDraftProvider は、ユーザーが作った配色の下書きを持ち、設定の下書きの1つとして保存する。
export function CustomPaletteDraftProvider({ children }: { children: ReactNode }) {
  const t = useTranslate();
  const saved = customPaletteList.useList();
  // edited は、編集している一覧。保存してある一覧のままなら null。
  const [edited, setEdited] = useState<TerminalPalette[] | null>(null);
  const palettes = edited ?? saved.presets;
  useDraftPart({
    dirty: edited !== null && !sameContents(edited, saved.presets),
    save: async () => {
      if (edited === null) return;
      // 名前を消したまま保存した配色は、sshc エンジンが断るので、決まった名前にする。
      await customPaletteList.replace(edited.map((palette) => palette.name.trim() === "" ? { ...palette, name: t("terminal.customPaletteUntitled") } : palette));
      // 保存しているあいだに変えたものは、まだ保存していないので残す。
      setEdited((current) => current === edited ? null : current);
    },
    discard: () => setEdited(null),
  });
  return (
    <CustomPaletteDraftContext.Provider value={{
      palettes,
      change: (next) => setEdited((current) => next(current ?? saved.presets)),
      unavailable: saved.loading || saved.busy || saved.error,
    }}>
      {children}
    </CustomPaletteDraftContext.Provider>
  );
}
