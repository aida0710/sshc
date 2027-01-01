import { useEffect, useRef, useState } from "react";
import { useTranslate } from "../i18n/context";
import type { TerminalGroupProps } from "./terminalGroup";
import { useSettingsDraft } from "./settingsDraftContext";
import type { SettingsDocument } from "./settingsStore";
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
  const { document, stored, editPreset, discarded, saving, savedCount } = useSettingsDraft();
  const terminalOf = (settings: SettingsDocument | null) => settings?.presets.find((preset) => preset.id === presetId)?.terminal ?? {};
  const presetFields = draftOf(terminalOf(document));
  // typed は、変えた欄だけを、打った文字のまま持つ。ほかの欄はプリセットに従うので、編集しているあいだにほかのマシンが
  // 変えた項目は、欄にも映り、保存で元に戻すこともない。
  const [typed, setTyped] = useState<Partial<TerminalDraft>>({});
  const draft = { ...presetFields, ...typed };
  const unusable = unusableNumbers(draft);
  const problemOf = (number: TypedNumber) => t(number.outOfRange, number.range);

  // 破棄したときと、別のプリセットを開いたときは、どの欄もプリセットに従う。描き始めたときに設定の下書きに変更が
  // あれば（ロックを解除して戻した下書き）、その欄から始める。次の変更は下書きの前の変更を置き換えるので、始めないと
  // ロックの前に変えた欄が元に戻る。
  // oxlint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setTyped(changedSince(presetFields, draftOf(terminalOf(stored)))), [discarded, presetId]);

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

// changedSince は、typed のうち、earlier に無いか、earlier と値が違う欄。既定に戻した欄の値は undefined のことがあるので、
// 値だけでなく、欄があるかも比べる。
function changedSince(typed: Partial<TerminalDraft>, earlier: Partial<TerminalDraft>): Partial<TerminalDraft> {
  const fields = Object.keys(typed) as (keyof TerminalDraft)[];
  return Object.fromEntries(fields.filter((field) => !(field in earlier) || typed[field] !== earlier[field]).map((field) => [field, typed[field]]));
}
