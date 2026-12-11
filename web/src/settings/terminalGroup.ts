import type { FieldReset } from "../ui/ResetToDefaultButton";
import { changedFromDefault, defaultsOf, type TerminalDraft, type TypedNumber } from "./terminalSettingsDraft";

// Settings > Terminal の欄の部品が受け取るもの。どの部品も、同じ1つの下書きを直す。
export type TerminalGroupProps = {
  draft: TerminalDraft;
  edit: (patch: Partial<TerminalDraft>) => void;
  // problems is what is wrong with a typed number, by its field.
  problems: Partial<Record<TypedNumber["field"], string>>;
};

// fieldReset は、行の fields を既定に戻す操作（行の名前の右の戻すボタン）。戻した値も下書きに置き、［保存］まで適用しない。
export function fieldReset({ draft, edit }: TerminalGroupProps, fields: readonly (keyof TerminalDraft)[]): FieldReset {
  return { changed: changedFromDefault(draft, fields), onReset: () => edit(defaultsOf(fields)) };
}
