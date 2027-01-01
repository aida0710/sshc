import { useRef } from "react";
import { paletteAttributes } from "../terminal/customPalettes";
import { shownColor } from "../terminal/paletteColors";
import { Segmented } from "../ui/surface";
import { useEditedPalettes } from "./customPaletteDraft";

type ColorSource = "standard" | "custom";

// ColorSourceChoice は、決まった色（さし色、配色の色、テーマの色、プリセットの色）のままにするか、自分で決める色に
// するかを選ぶ部品である。color は自分で決めた色（#rrggbb）で、決まった色のままなら null。
export function ColorSourceChoice({ label, color, choiceLabels, startFrom, startColor = "", palette = "", onChange }: {
  // label は、選ぶ部品の名前。
  label: string;
  color: string | null;
  choiceLabels: { standard: string; custom: string };
  // 自分で決める色に替えるときは、いま画面にある色（variable の CSS 変数）から始める。替えただけでは見た目が変わらず、
  // 色を動かして初めて変わる。withoutStyles は、スタイルシートが無いとき（テスト）に始める色。
  startFrom: { variable: string; withoutStyles: string };
  // startColor は、startFrom の変数の色の代わりに、いま画面に出ている色（#rrggbb。プリセットが決めた背景色など）。
  // 無ければ空。
  startColor?: string;
  // palette は、startFrom をターミナルの配色の色で読むときの、配色の名前（自作の配色の id も）。空なら画面のテーマの色で
  // 読む。
  palette?: string;
  onChange: (color: string | null) => void;
}) {
  const chosen: ColorSource = color === null ? "standard" : "custom";
  const probe = useRef<HTMLSpanElement>(null);
  const customPalettes = useEditedPalettes();

  function choose(next: ColorSource) {
    if (next === chosen) return;
    if (next === "standard") return onChange(null);
    if (startColor !== "") return onChange(startColor);
    onChange((probe.current === null ? null : shownColor(probe.current, startFrom.variable)) ?? startFrom.withoutStyles);
  }

  return (
    <>
      {/* 配色の色は、配色を当てた要素にだけある。テーマの属性は付けない。付けると、さし色がそのテーマの既定に戻り、さし色から
          始める色（リモートセッションの枠）が画面の色と変わる。 */}
      <span ref={probe} {...paletteAttributes(palette, customPalettes)} hidden />
      <Segmented
        label={label}
        value={chosen}
        options={[
          { value: "standard", label: choiceLabels.standard },
          { value: "custom", label: choiceLabels.custom },
        ]}
        onChange={choose}
      />
    </>
  );
}
