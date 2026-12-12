import { useRef, type ReactNode } from "react";
import { useTranslate } from "../i18n/context";
import { importPalette } from "../terminal/paletteImport";
import type { PaletteColors } from "../terminal/paletteColors";
import { Icon, type IconName } from "../ui/icons";
import { paletteCardGrid } from "./PaletteCards";
import { useSettingAnchor } from "./settingSpotlight";

export type NewPalette = { name: string; colors: PaletteColors };

// CustomPaletteActions は、配色のカードの後ろに並べる、配色を作る2枚のカード。［新しい配色］は今選んでいる配色の色
// （shownColors）から作り、［ファイルから取り込む］はほかのターミナルの配色のファイルを読む。読めなかったことは
// onImportResult で伝え、呼び手が理由を出す。
export function CustomPaletteActions({ disabled, newName, shownColors, onAdd, onImportResult }: {
  disabled: boolean;
  newName: string;
  // shownColors は、今選んでいる配色の色。まだ読めていなければ null で、そのあいだ［新しい配色］は押せない。
  shownColors: PaletteColors | null;
  onAdd: (palette: NewPalette) => void;
  onImportResult: (imported: boolean) => void;
}) {
  const t = useTranslate();
  const anchor = useSettingAnchor("custom-palettes");
  const fileInput = useRef<HTMLInputElement>(null);

  async function importFile(file: File) {
    const imported = importPalette({ fileName: file.name, text: await file.text() });
    onImportResult(imported !== null);
    if (imported !== null) onAdd({ name: imported.name || t("terminal.customPaletteUntitled"), colors: imported.colors });
  }

  return (
    <div {...anchor} className={paletteCardGrid}>
      <ActionCard icon="plus" disabled={disabled || shownColors === null}
        onClick={() => { if (shownColors !== null) onAdd({ name: newName, colors: shownColors }); }}>
        {t("terminal.customPaletteNew")}
      </ActionCard>
      <ActionCard icon="upload" disabled={disabled} onClick={() => fileInput.current?.click()}>
        {t("terminal.customPaletteImport")}
      </ActionCard>
      <input ref={fileInput} type="file" hidden aria-hidden="true" tabIndex={-1}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file !== undefined) void importFile(file);
        }} />
    </div>
  );
}

// ActionCard は、点線の枠のカードの形のボタン。押せないときの見た目は index.css の :disabled の決まりが付ける。
function ActionCard({ icon, disabled, onClick, children }: { icon: IconName; disabled: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick}
      className="flex min-h-24 flex-col items-center justify-center gap-1.5 rounded-inset border border-dashed border-control-line px-3 py-4 text-ui text-ink-muted transition-colors hover:border-ink-faint hover:text-ink">
      <Icon name={icon} className="size-4" />
      {children}
    </button>
  );
}
