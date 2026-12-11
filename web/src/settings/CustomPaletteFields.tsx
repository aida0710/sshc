import { useRef, useState } from "react";
import { useTranslate } from "../i18n/context";
import { useTheme } from "../theme/context";
import { themeAttributes } from "../theme/theme";
import { customPaletteOf, maxCustomPaletteNameLength, maxCustomPalettes, paletteAttributes } from "../terminal/customPalettes";
import { shownPaletteColors, type PaletteColors } from "../terminal/paletteColors";
import { importPalette } from "../terminal/paletteImport";
import { newIdentifier } from "../ui/randomIdentifier";
import { Button } from "../ui/surface";
import { CustomPaletteEditor } from "./CustomPaletteEditor";
import { useCustomPaletteDraft } from "./customPaletteDraft";
import { SettingRow } from "./SettingRow";
import type { TerminalGroupProps } from "./terminalGroup";

// 自分で作る配色: 今見えている色から新しい配色を作るか、ほかのターミナルの配色のファイルを取り込む。作った配色を
// 選んでいるあいだは、その名前と色を編集できる。
export function CustomPaletteFields(props: TerminalGroupProps) {
  const t = useTranslate();
  const { draft, edit } = props;
  const { palettes, change, unavailable } = useCustomPaletteDraft();
  const { resolved } = useTheme();
  // shownProbe は、今の配色の色を読むための見えない要素。配色が画面のテーマの色なら、テーマの色を読む。
  const shownProbe = useRef<HTMLSpanElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [importFailed, setImportFailed] = useState(false);
  const selected = customPaletteOf(palettes, draft.palette);
  const full = palettes.length >= maxCustomPalettes;
  const shownPalette = paletteAttributes(draft.palette, palettes);

  function add(name: string, colors: PaletteColors) {
    const id = newIdentifier();
    change((current) => [...current, { id, name: name.slice(0, maxCustomPaletteNameLength), colors }]);
    edit({ palette: id });
  }

  async function importFile(file: File) {
    const imported = importPalette({ fileName: file.name, text: await file.text() });
    setImportFailed(imported === null);
    if (imported !== null) add(imported.name || t("terminal.customPaletteUntitled"), imported.colors);
  }

  return (
    <>
      <SettingRow setting="custom-palettes" label={t("terminal.customPalettesLabel")}
        hint={full ? t("terminal.customPalettesFull", { count: maxCustomPalettes }) : t("terminal.customPalettesHint")}
        error={importFailed ? t("terminal.customPaletteImportFailed") : undefined} interactiveChildren>
        <span className="flex flex-wrap gap-2">
          <span ref={shownProbe} hidden {...themeAttributes(resolved)}
            {...(shownPalette["data-term-palette"] === undefined ? {} : { "data-term-palette": shownPalette["data-term-palette"] })} style={shownPalette.style} />
          <Button disabled={full || unavailable}
            onClick={() => {
              if (shownProbe.current === null) return;
              add(t("terminal.customPaletteNewName", { number: palettes.length + 1 }), shownPaletteColors(shownProbe.current));
            }}>
            {t("terminal.customPaletteNew")}
          </Button>
          <Button disabled={full || unavailable} onClick={() => fileInput.current?.click()}>{t("terminal.customPaletteImport")}</Button>
          <input ref={fileInput} type="file" hidden aria-hidden="true" tabIndex={-1}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file !== undefined) void importFile(file);
            }} />
        </span>
      </SettingRow>
      {selected === undefined ? null : (
        <CustomPaletteEditor
          palette={selected}
          disabled={unavailable}
          onChange={(next) => change((current) => current.map((palette) => palette.id === next.id ? next : palette))}
          onDelete={() => {
            change((current) => current.filter((palette) => palette.id !== selected.id));
            edit({ palette: "", ...(draft.lightPalette === selected.id ? { lightPalette: "" } : {}) });
          }}
        />
      )}
    </>
  );
}
