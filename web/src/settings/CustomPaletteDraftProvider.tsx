import { useState, type ReactNode } from "react";
import { useTranslate } from "../i18n/context";
import { useDraftHeldOnLock, useHeldDraft } from "../routing/useDraftAcrossLock";
import { customPaletteList, customPaletteOf, maxCustomPalettes } from "../terminal/customPalettes";
import type { TerminalPalette } from "../terminal/paletteColors";
import { sameContents } from "../ui/jsonContents";
import { changedNameProblemMessage } from "../ui/nameProblemMessage";
import { revealInvisibleCharacters } from "../ui/unicodeFormatCharacters";
import { CustomPaletteDraftContext } from "./customPaletteDraft";
import { withPaletteEdit, type PaletteEdit } from "./paletteEdit";
import { useDraftPart, useDraftProblem } from "./settingsDraftContext";

// storePalettes は、保存してある一覧を next にする。すでに同じなら書かない。
async function storePalettes(next: TerminalPalette[]) {
  if (!sameContents(next, customPaletteList.currentList())) await customPaletteList.replace(next);
}

// keepingDeleted は、next に、保存してある一覧から消した配色を戻したもの。
function keepingDeleted(next: TerminalPalette[]): TerminalPalette[] {
  const deleted = customPaletteList.currentList().filter((saved) => !next.some((palette) => palette.id === saved.id));
  return [...next, ...deleted];
}

// usePaletteNameProblem は、保存する配色 palettes に使用できない名前があるあいだ、［保存］を止める。理由は名前の欄の
// そばに出る（PalettePanel）。欄は選んでいる配色（nameFieldOf）のものしか出ないので、ほかの配色の名前なら、どの配色かを
// 添えて帯に出す。saved は保存してある一覧で、そこから名前を変えていない配色は止めない。
function usePaletteNameProblem({ palettes, saved, nameFieldOf }: {
  palettes: readonly TerminalPalette[];
  saved: readonly TerminalPalette[];
  nameFieldOf: string;
}): void {
  const t = useTranslate();
  const problems = palettes.flatMap(({ id, name }) => {
    const problem = changedNameProblemMessage(t, "palette", { name, savedName: customPaletteOf(saved, id)?.name });
    // 双方向制御文字をそのまま描くと、帯の文まで並ぶ順が入れ替わる。
    return problem === "" ? [] : [{ id, text: t("terminal.customPaletteNameProblem", { name: revealInvisibleCharacters(name), problem }) }];
  });
  const outOfSight = problems.find(({ id }) => id !== nameFieldOf);
  useDraftProblem((outOfSight ?? problems[0])?.text ?? "", { outOfSight: outOfSight !== undefined, heldOnLock: true });
}

// heldDraftName は、ロックのあいだ残す下書きの名前。
const heldDraftName = "settings:custom-palettes";

// CustomPaletteDraftProvider は、ユーザーが作った配色の下書きを持ち、設定の下書きの1つとして保存する。プリセットは
// 配色を id で選ぶので、ロックのあいだも設定の下書きと一緒に残す。片方だけ残すと、解除したあとの保存で、プリセットが
// 無い配色を選ぶ。
export function CustomPaletteDraftProvider({ nameFieldOf = "", children }: {
  // nameFieldOf は、名前の欄が今の画面に出ている配色の id。出ていなければ空。
  nameFieldOf?: string;
  children: ReactNode;
}) {
  const t = useTranslate();
  const saved = customPaletteList.useList();
  // edit は、保存していない変更。保存してある一覧のままなら null。
  const [edit, setEdit] = useState<PaletteEdit | null>(useHeldDraft<PaletteEdit>(heldDraftName));
  const palettes = withPaletteEdit(saved.presets, edit);
  const dirty = !sameContents(palettes, saved.presets);
  useDraftHeldOnLock(heldDraftName, dirty ? edit : null);
  usePaletteNameProblem({ palettes, saved: saved.presets, nameFieldOf });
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
