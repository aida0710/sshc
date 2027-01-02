import { useState, type ReactNode } from "react";
import { useTranslate } from "../i18n/context";
import { useDraftHeldOnLock, useHeldDraft } from "../routing/useDraftAcrossLock";
import { customPaletteList, maxCustomPalettes } from "../terminal/customPalettes";
import type { TerminalPalette } from "../terminal/paletteColors";
import { sameContents } from "../ui/jsonContents";
import { CustomPaletteDraftContext } from "./customPaletteDraft";
import { withPaletteEdit, type PaletteEdit } from "./paletteEdit";
import { useDraftPart } from "./settingsDraftContext";

// storePalettes は、保存してある一覧を next にする。すでに同じなら書かない。
async function storePalettes(next: TerminalPalette[]) {
  if (!sameContents(next, customPaletteList.currentList())) await customPaletteList.replace(next);
}

// keepingDeleted は、next に、保存してある一覧から消した配色を戻したもの。
function keepingDeleted(next: TerminalPalette[]): TerminalPalette[] {
  const deleted = customPaletteList.currentList().filter((saved) => !next.some((palette) => palette.id === saved.id));
  return [...next, ...deleted];
}

// heldDraftName は、ロックのあいだ残す下書きの名前。
const heldDraftName = "settings:custom-palettes";

// CustomPaletteDraftProvider は、ユーザーが作った配色の下書きを持ち、設定の下書きの1つとして保存する。プリセットは
// 配色を id で選ぶので、ロックのあいだも設定の下書きと一緒に残す。片方だけ残すと、解除したあとの保存で、プリセットが
// 無い配色を選ぶ。
export function CustomPaletteDraftProvider({ children }: { children: ReactNode }) {
  const t = useTranslate();
  const saved = customPaletteList.useList();
  // edit は、保存していない変更。保存してある一覧のままなら null。
  const [edit, setEdit] = useState<PaletteEdit | null>(useHeldDraft<PaletteEdit>(heldDraftName));
  const palettes = withPaletteEdit(saved.presets, edit);
  const dirty = !sameContents(palettes, saved.presets);
  useDraftHeldOnLock(heldDraftName, dirty ? edit : null);
  // 名前を消したまま保存した配色は、sshc エンジンが断るので、決まった名前にする。
  const named = () => palettes.map((palette) => palette.name.trim() === "" ? { ...palette, name: t("terminal.customPaletteUntitled") } : palette);
  useDraftPart({
    dirty,
    heldOnLock: true,
    // プリセットは配色を id で選ぶ。足した配色はプリセットより先に保存し、消した配色はプリセットを保存してから除く。
    // どこで失敗しても、プリセットが無い配色を選んだままにならない。
    saveBeforeSettings: async () => {
      const next = keepingDeleted(named());
      // 上限まで作ってあるときは、消した配色を残す場所が無いので、ここで除く。
      await storePalettes(next.length > maxCustomPalettes ? named() : next);
    },
    save: async () => {
      await storePalettes(named());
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
