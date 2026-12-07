import { parseAccentColor } from "../theme/accentColor";
import { Segmented } from "../ui/surface";
import { ColorCodeInput } from "./ColorCodeInput";

type ColorChoice = "standard" | "custom";

// OptionalColorField は、決まった色（さし色、配色の色、テーマの色）のままにするか、自分で決める色にするかを選ぶ欄で
// ある。color は自分で決めた色（#rrggbb）で、決まった色のままなら null。
export function OptionalColorField({ label, color, choiceLabels, startFrom, contrastAgainst, contrastPalette = "", labels, onChange }: {
  // label は、選ぶ部品の名前。
  label: string;
  color: string | null;
  choiceLabels: { standard: string; custom: string };
  // 自分で決める色に替えるときは、いま画面にある色（variable の CSS 変数）から始める。替えただけでは見た目が変わらず、
  // 色を動かして初めて変わる。withoutStyles は、スタイルシートが無いとき（テスト）に始める色。
  startFrom: { variable: string; withoutStyles: string };
  // contrastAgainst は、この色と見分けられないと困る色の CSS 変数。
  contrastAgainst: string;
  // contrastPalette は、contrastAgainst をターミナルの配色の色で読むときの、配色の名前。空ならテーマの色で読む。
  contrastPalette?: string;
  labels: { picker: string; code: string; lowContrast: string };
  onChange: (color: string | null) => void;
}) {
  const chosen: ColorChoice = color === null ? "standard" : "custom";

  function choose(next: ColorChoice) {
    if (next === chosen) return;
    if (next === "standard") return onChange(null);
    onChange(parseAccentColor(getComputedStyle(document.documentElement).getPropertyValue(startFrom.variable)) ?? startFrom.withoutStyles);
  }

  return (
    <div className="flex flex-col items-start gap-3">
      <Segmented
        label={label}
        value={chosen}
        options={[
          { value: "standard", label: choiceLabels.standard },
          { value: "custom", label: choiceLabels.custom },
        ]}
        onChange={choose}
      />
      {color === null ? null : <ColorCodeInput color={color} labels={labels} contrastAgainst={contrastAgainst} contrastPalette={contrastPalette} onChange={onChange} />}
    </div>
  );
}
