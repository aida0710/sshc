import { ColorCodeInput } from "./ColorCodeInput";
import { ColorSourceChoice } from "./ColorSourceChoice";

// OptionalColorField は、設定の画面で、決まった色のままにするか自分で決める色にするかを選び、自分で決める色を
// ピッカーとコードで入れる欄である。color は自分で決めた色（#rrggbb）で、決まった色のままなら null。
export function OptionalColorField({ label, color, choiceLabels, startFrom, contrastAgainst, contrastPalette = "", labels, onChange }: {
  label: string;
  color: string | null;
  choiceLabels: { standard: string; custom: string };
  startFrom: { variable: string; withoutStyles: string };
  // contrastAgainst は、この色と見分けられないと困る色の CSS 変数。
  contrastAgainst: string;
  // contrastPalette は、contrastAgainst をターミナルの配色の色で読むときの、配色の名前。空ならテーマの色で読む。
  contrastPalette?: string;
  labels: { picker: string; code: string; lowContrast: string };
  onChange: (color: string | null) => void;
}) {
  return (
    <div className="flex flex-col items-start gap-3">
      <ColorSourceChoice label={label} color={color} choiceLabels={choiceLabels} startFrom={startFrom} onChange={onChange} />
      {color === null ? null : <ColorCodeInput color={color} labels={labels} contrastAgainst={contrastAgainst} contrastPalette={contrastPalette} onChange={onChange} />}
    </div>
  );
}
