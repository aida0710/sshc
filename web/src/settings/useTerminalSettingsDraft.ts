import { useEffect, useRef, useState } from "react";
import { useTranslate } from "../i18n/context";
import type { TerminalGroupProps } from "./terminalGroup";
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
  const { document, editPreset, discarded, saving, savedCount } = useSettingsDraft();
  const preset = document?.presets.find((candidate) => candidate.id === presetId);
  // typed は、変えた欄だけを、打った文字のまま持つ。ほかの欄はプリセットに従うので、編集しているあいだにほかのマシンが
  // 変えた項目は、欄にも映り、保存で元に戻すこともない。
  const [typed, setTyped] = useState<Partial<TerminalDraft>>({});
  const draft = { ...draftOf(preset?.terminal ?? {}), ...typed };
  const unusable = unusableNumbers(draft);
  const problemOf = (number: TypedNumber) => t(number.outOfRange, number.range);

  // 破棄したときと、別のプリセットを開いたときは、どの欄もプリセットに従う。
  useEffect(() => setTyped({}), [discarded, presetId]);

  // 保存し終えたら、保存した欄はプリセットに従う。保存を待つあいだに変えた欄は、まだ保存していないので残す。
  const typedWhenSaving = useRef<Partial<TerminalDraft>>({});
  useEffect(() => {
    if (saving) typedWhenSaving.current = typed;
    // 保存を始めたときに1回だけ覚える。
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [saving]);
  useEffect(() => setTyped((current) => changedSince(current, typedWhenSaving.current)), [savedCount]);

  function edit(patch: Partial<TerminalDraft>) {
    const next = { ...typed, ...patch };
    setTyped(next);
    if (unusableNumbers({ ...draft, ...patch }).length > 0) return;
    editPreset(presetId, "terminal", ({ terminal: previous, ...current }) => {
      const terminal = settingsOf({ ...draftOf(previous ?? {}), ...next });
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

// changedSince は、typed のうち、earlier と値が違う欄。
function changedSince(typed: Partial<TerminalDraft>, earlier: Partial<TerminalDraft>): Partial<TerminalDraft> {
  const fields = Object.keys(typed) as (keyof TerminalDraft)[];
  return Object.fromEntries(fields.filter((field) => typed[field] !== earlier[field]).map((field) => [field, typed[field]]));
}
