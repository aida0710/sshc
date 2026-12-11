import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { maxCustomPaletteNameLength } from "../terminal/customPalettes";
import { paletteColorKeys, type PaletteColorKey, type TerminalPalette } from "../terminal/paletteColors";
import { control } from "../ui/form";
import { Button } from "../ui/surface";
import { FieldRow } from "../ui/FieldRow";

const colorLabels: Record<PaletteColorKey, MessageKey> = {
  background: "terminal.paletteColor.background",
  foreground: "terminal.paletteColor.foreground",
  cursor: "terminal.paletteColor.cursor",
  selection: "terminal.paletteColor.selection",
  black: "terminal.paletteColor.black",
  red: "terminal.paletteColor.red",
  green: "terminal.paletteColor.green",
  yellow: "terminal.paletteColor.yellow",
  blue: "terminal.paletteColor.blue",
  magenta: "terminal.paletteColor.magenta",
  cyan: "terminal.paletteColor.cyan",
  white: "terminal.paletteColor.white",
  brightBlack: "terminal.paletteColor.brightBlack",
  brightRed: "terminal.paletteColor.brightRed",
  brightGreen: "terminal.paletteColor.brightGreen",
  brightYellow: "terminal.paletteColor.brightYellow",
  brightBlue: "terminal.paletteColor.brightBlue",
  brightMagenta: "terminal.paletteColor.brightMagenta",
  brightCyan: "terminal.paletteColor.brightCyan",
  brightWhite: "terminal.paletteColor.brightWhite",
};

// 色の欄は、地・字・カーソル・選択範囲の4つ、ANSI の8色、明るい8色の段に分けて並べる。ANSI の2つの段は段に名前を
// 付け、欄の横には色の名前だけを出す（明るい8色も「赤」と出し、「明るい赤」と並べて幅を取らない）。欄の名前は、
// 読み上げのために「明るい赤」のまま持つ。
const colorRows: readonly { caption?: MessageKey; keys: readonly PaletteColorKey[]; shortNames?: readonly PaletteColorKey[] }[] = [
  { keys: paletteColorKeys.slice(0, 4) },
  { caption: "terminal.paletteColorsNormal", keys: paletteColorKeys.slice(4, 12) },
  { caption: "terminal.paletteColorsBright", keys: paletteColorKeys.slice(12), shortNames: paletteColorKeys.slice(4, 12) },
];

// 選んでいる自作の配色の、名前と 20 の色。変えた色はすぐ見本とターミナルの見た目の下書きに映り、下の帯で保存する。
export function CustomPaletteEditor({ palette, disabled, onChange, onDelete }: {
  palette: TerminalPalette;
  disabled: boolean;
  onChange: (palette: TerminalPalette) => void;
  onDelete: () => void;
}) {
  const t = useTranslate();
  return (
    <>
      <FieldRow label={t("terminal.customPaletteNameLabel")} interactiveChildren>
        <span className="flex flex-wrap items-center gap-2">
          <input type="text" className={control} value={palette.name} maxLength={maxCustomPaletteNameLength} disabled={disabled}
            aria-label={t("terminal.customPaletteNameLabel")}
            onChange={(event) => onChange({ ...palette, name: event.target.value })} />
          <Button kind="dangerText" disabled={disabled} onClick={onDelete}>{t("terminal.customPaletteDelete")}</Button>
        </span>
      </FieldRow>
      <FieldRow label={t("terminal.customPaletteColorsLabel")} interactiveChildren>
        <span className="flex flex-col gap-3">
          {colorRows.map((row) => (
            <span key={row.keys[0]} className="flex flex-col gap-1.5">
              {row.caption === undefined ? null : <span className="text-xs text-ink-muted">{t(row.caption)}</span>}
              {/* 欄の幅に合わせて、色の名前が切れない数だけ並べる。 */}
              <span className="grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-x-3 gap-y-2">
                {row.keys.map((key, index) => (
                  <label key={key} className="flex min-w-0 items-center gap-2 text-xs text-ink-muted">
                    <input type="color" value={palette.colors[key]} disabled={disabled} aria-label={t(colorLabels[key])}
                      className="h-8 w-10 shrink-0 cursor-pointer rounded-md border border-control-line bg-control p-0.5 mobile-layout:h-11 mobile-layout:w-12"
                      onChange={(event) => onChange({ ...palette, colors: { ...palette.colors, [key]: event.target.value } })} />
                    <span aria-hidden="true" className="truncate">{t(colorLabels[row.shortNames?.[index] ?? key])}</span>
                  </label>
                ))}
              </span>
            </span>
          ))}
        </span>
      </FieldRow>
    </>
  );
}
