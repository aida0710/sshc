import { useEffect, useState } from "react";
import { useTranslate } from "../i18n/context";
import type { TerminalGroupProps } from "./TerminalSettingsFields";
import { useSettingsDraft } from "./settingsDraftContext";
import { draftOf, settingsOf, unusableNumbers, type TerminalDraft, type TypedNumber } from "./terminalSettingsDraft";

// useTerminalSettingsDraft は、presetId のプリセットのターミナルの設定を、打った文字のまま持つ。数は打っている
// あいだ文字で持ち、使える値になってから設定の下書きに置く。画面の設定のページ（Terminal）と sshc エンジンの設定の
// ページ（Sessions）が、それぞれの欄に使う。
export function useTerminalSettingsDraft(presetId: string): {
  ready: boolean;
  draft: TerminalDraft;
  unusable: TypedNumber[];
  problemOf: (number: TypedNumber) => string;
  groupProps: TerminalGroupProps;
} {
  const t = useTranslate();
  const { document, editPreset, discarded, savedCount } = useSettingsDraft();
  const preset = document?.presets.find((candidate) => candidate.id === presetId);
  // typed is what the fields hold once one was changed, with numbers as they were typed; until then they follow the
  // preset.
  const [typed, setTyped] = useState<TerminalDraft | null>(null);
  const draft = typed ?? draftOf(preset?.terminal ?? {});
  const unusable = unusableNumbers(draft);
  const problemOf = (number: TypedNumber) => t(number.outOfRange, number.range);

  // Once discarded or saved, and for another preset, the fields follow the preset again. What was typed while a save
  // ran is in the draft already, unless it cannot be saved yet.
  const unusableNow = unusable.length > 0;
  useEffect(() => setTyped(null), [discarded, presetId]);
  useEffect(() => {
    if (!unusableNow) setTyped(null);
    // Runs when a save lands, not when a number becomes usable.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [savedCount]);

  function edit(patch: Partial<TerminalDraft>) {
    const next = { ...draft, ...patch };
    setTyped(next);
    if (unusableNumbers(next).length > 0) return;
    editPreset(presetId, "terminal", ({ terminal: _previous, ...current }) => {
      const terminal = settingsOf(next);
      return Object.keys(terminal).length === 0 ? current : { ...current, terminal };
    });
  }

  return {
    ready: document !== null,
    draft,
    unusable,
    problemOf,
    groupProps: { draft, edit, problems: Object.fromEntries(unusable.map((number) => [number.field, problemOf(number)])) },
  };
}
