import { useId } from "react";
import { useTranslate } from "../i18n/context";
import { maxCustomPaletteNameLength, paletteAttributes, takenPaletteNames } from "../terminal/customPalettes";
import type { PaletteColors, TerminalPalette } from "../terminal/paletteColors";
import { FieldProblems } from "../ui/FieldProblems";
import { control } from "../ui/form";
import { uniqueNameProblemMessage } from "../ui/nameProblemMessage";
import { Button } from "../ui/surface";
import { PaletteColorSwatches } from "./PaletteColorSwatches";
import { TerminalPreview } from "./TerminalPreview";
import type { TerminalDraft } from "./terminalSettingsDraft";

type PalettePanelProps = {
  draft: TerminalDraft;
  // title は、選んでいる配色の名前。
  title: string;
  // editable は、選んでいる配色が自作のときのその配色。用意した配色なら undefined で、色を見せるだけにする。
  editable: TerminalPalette | undefined;
  // savedName は、editable の保存してある名前。まだ保存していない配色なら undefined。
  savedName: string | undefined;
  custom: readonly TerminalPalette[];
  colors: PaletteColors | null;
  disabled: boolean;
  canDuplicate: boolean;
  onEdit: (palette: TerminalPalette) => void;
  onDuplicate: () => void;
  onDelete: () => void;
};

// PalettePanel は、選んでいる配色の区画。左に配色の 20 の色、右にその配色で描いた大きな見本を置く。自作の配色なら、
// 名前と色をその場で変えられ、変えた色はすぐ見本に映る（ターミナルには、下の帯で保存したときに映る）。板が狭いとき
// （スマホ、狭い窓）は、色の下に見本を置く。
export function PalettePanel({ draft, title, editable, savedName, custom, colors, disabled, canDuplicate, onEdit, onDuplicate, onDelete }: PalettePanelProps) {
  const t = useTranslate();
  const attributes = paletteAttributes(draft.palette, custom);
  const nameProblemId = useId();
  const nameProblem = editable === undefined ? "" : uniqueNameProblemMessage(t, "palette", {
    name: editable.name, savedName, takenNames: takenPaletteNames(custom, editable.id),
  });
  const duplicate = <Button disabled={disabled || !canDuplicate} onClick={onDuplicate}>{t("terminal.customPaletteDuplicate")}</Button>;
  return (
    <section aria-label={title} className="@container/palette flex flex-col gap-4 rounded-inset border border-line bg-surface p-4">
      {editable === undefined ? (
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="truncate text-sm font-medium text-ink">{title}</span>
            <span className="text-xs text-ink-faint">{t("terminal.builtInPaletteNote")}</span>
          </div>
          {duplicate}
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <input type="text" className={`${control} min-w-0 flex-1 basis-48`} value={editable.name} maxLength={maxCustomPaletteNameLength} disabled={disabled}
              aria-label={t("terminal.customPaletteNameLabel")}
              aria-invalid={nameProblem !== ""} aria-describedby={nameProblem === "" ? undefined : nameProblemId}
              onChange={(event) => onEdit({ ...editable, name: event.target.value })} />
            {duplicate}
            <Button kind="dangerText" disabled={disabled} onClick={onDelete}>{t("terminal.customPaletteDelete")}</Button>
          </div>
          <FieldProblems problems={[{ id: nameProblemId, field: t("terminal.customPaletteNameLabel"), text: nameProblem }]} />
        </div>
      )}
      <div className="grid gap-5 @3xl/palette:grid-cols-[minmax(0,1fr)_22rem] @3xl/palette:items-start">
        <div {...(attributes["data-term-palette"] === undefined ? {} : { "data-term-palette": attributes["data-term-palette"] })} style={attributes.style}>
          <PaletteColorSwatches colors={colors} disabled={disabled}
            onChange={editable === undefined ? undefined : (next) => onEdit({ ...editable, colors: next })} />
        </div>
        <TerminalPreview draft={draft} palette={draft.palette} size="large" />
      </div>
    </section>
  );
}
