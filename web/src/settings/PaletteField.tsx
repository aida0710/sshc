import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslate } from "../i18n/context";
import { firstUnusedName } from "../rules/duplicateNames";
import { automaticPaletteName, customPaletteList, customPaletteOf, maxCustomPalettes, paletteChoices, takenPaletteNames } from "../terminal/customPalettes";
import type { TerminalPalette } from "../terminal/paletteColors";
import { fieldErrorText } from "../ui/form";
import { newIdentifier } from "../ui/randomIdentifier";
import { ResetToDefaultButton } from "../ui/ResetToDefaultButton";
import { withoutBidirectionalControls } from "../ui/unicodeFormatCharacters";
import { CustomPaletteActions, type NewPalette } from "./CustomPaletteActions";
import { useCustomPaletteDraft } from "./customPaletteDraft";
import { PaletteCards } from "./PaletteCards";
import { PalettePanel } from "./PalettePanel";
import { useSettingAnchor } from "./settingSpotlight";
import { fieldReset, type TerminalGroupProps } from "./terminalGroup";
import { useShownPaletteColors } from "./useShownPaletteColors";

// PaletteField は、Settings > Terminal の配色の区画。配色をカードで選び、自作の配色を作り・取り込み、選んでいる配色の
// 色と見本を下の区画に出す。配色の選択と自作の配色は、どちらも下書きに置き、下の帯で保存したときにターミナルに映る。
// カードを並べる幅が要るので、ほかの行のような名前と欄の2列にはしない。
export function PaletteField(props: TerminalGroupProps) {
  const t = useTranslate();
  const { draft, edit } = props;
  const { palettes, change, unavailable } = useCustomPaletteDraft();
  const shown = useShownPaletteColors(draft.palette, palettes);
  const [importFailed, setImportFailed] = useState(false);
  const anchor = useSettingAnchor("palette");
  const hintId = useId();
  const cards = useRef<HTMLDivElement>(null);
  const selected = customPaletteOf(palettes, draft.palette);
  const savedName = customPaletteOf(customPaletteList.useList().presets, draft.palette)?.name;
  const full = palettes.length >= maxCustomPalettes;
  const named = paletteTitle(draft.palette, palettes);
  const title = named === undefined ? t("terminal.paletteFollowsTheme") : named.trim() === "" ? t("terminal.customPaletteUntitled") : named;
  const reset = fieldReset(props, ["palette"]);
  const newName = firstUnusedName((number) => t("terminal.customPaletteNewName", { number }), {
    first: palettes.length + 1, takenNames: takenPaletteNames(palettes, undefined),
  });

  function add({ name, colors }: NewPalette) {
    const id = newIdentifier();
    change((current) => [...current, { id, name: automaticPaletteName(name, current), colors }]);
    edit({ palette: id });
  }

  function duplicate() {
    if (shown.colors === null) return;
    // コピーの名前は新しい名前なので、双方向制御文字があると保存できない。元の配色の名前から引き継がない。
    const copiedName = withoutBidirectionalControls(title).trim() || t("terminal.customPaletteUntitled");
    // 画面のテーマに従う配色には名前が無いので、新しい配色と同じ名前にする。
    const name = draft.palette === ""
      ? newName
      : t("terminal.customPaletteCopyName", { name: copiedName });
    add({ name, colors: shown.colors });
  }

  function remove(palette: TerminalPalette) {
    change((current) => current.filter((candidate) => candidate.id !== palette.id));
    edit({ palette: "", ...(draft.lightPalette === palette.id ? { lightPalette: "" } : {}) });
  }

  return (
    <div {...anchor} className="group/row flex flex-col gap-3.5 pb-5">
      <div className="flex flex-col gap-0.5">
        <div className="flex items-center gap-1">
          <span className="text-sm font-medium text-ink">{t("terminal.paletteLabel")}</span>
          <ResetToDefaultButton name={t("terminal.paletteLabel")} reset={{
            changed: reset.changed,
            // 戻すとボタンが消えるので、フォーカスを選び直したカードへ移す。先に描き直して、選んだカードを確かめる。
            onReset: () => {
              flushSync(reset.onReset);
              cards.current?.querySelector<HTMLInputElement>("input:checked")?.focus();
            },
          }} />
        </div>
        <span id={hintId} className="text-xs leading-[18px] text-ink-faint">{t("terminal.paletteHint")}</span>
      </div>
      <PaletteCards value={draft.palette} custom={palettes} label={t("terminal.paletteLabel")} hintId={hintId} groupRef={cards}
        onChange={(next) => edit({ palette: next })} />
      <div className="flex flex-col gap-1.5">
        <CustomPaletteActions disabled={full || unavailable} newName={newName}
          shownColors={shown.colors} onAdd={add} onImportResult={(imported) => setImportFailed(!imported)} />
        <span className="text-xs leading-[18px] text-ink-faint">
          {full ? t("terminal.customPalettesFull", { count: maxCustomPalettes }) : t("terminal.customPalettesHint")}
        </span>
        {importFailed ? <span aria-live="polite" className={fieldErrorText}>{t("terminal.customPaletteImportFailed")}</span> : null}
      </div>
      <PalettePanel draft={draft} title={title} editable={selected} savedName={savedName} custom={palettes} colors={shown.colors}
        disabled={unavailable} canDuplicate={!full}
        onEdit={(next) => change((current) => current.map((palette) => palette.id === next.id ? next : palette))}
        onDuplicate={duplicate}
        onDelete={() => { if (selected !== undefined) remove(selected); }} />
      <span {...shown.probe} />
    </div>
  );
}

// paletteTitle は、配色 name の名前。画面のテーマに従う配色（空の名前）と、どこにも無い名前は undefined。
function paletteTitle(name: string, custom: readonly TerminalPalette[]): string | undefined {
  if (name === "") return undefined;
  return paletteChoices(custom).find((choice) => choice.name === name)?.label;
}
