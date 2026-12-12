/* oxlint-disable sshc/no-literal-ui-text -- カードの見本はターミナルの出力を真似たもので、どの言語でも同じに出る */
import type { Ref } from "react";
import { useTranslate } from "../i18n/context";
import { paletteAttributes } from "../terminal/customPalettes";
import { normalColorKeys, paletteColorProperty, type TerminalPalette } from "../terminal/paletteColors";
import { palettes } from "../terminal/palettes";
import { tagClass } from "../ui/Tag";

// paletteCardGrid は、配色のカードの並べ方。スマホは2列、広い所は板の幅に合わせて増やす。作る・取り込むカードも同じ
// 並べ方にして、列をそろえる。
export const paletteCardGrid = "grid grid-cols-2 gap-2.5 @lg:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] @lg:gap-3.5";


type PaletteCard = { name: string; label: string; custom: boolean };

// PaletteCards は、配色をカードで選ぶ欄。カードはどれも、その配色で描いた小さなターミナルの見本を持つ。自作の配色を
// 先に、続けて画面のテーマに従う配色と、用意した配色を並べる。選ぶのは radio で、矢印キーで隣へ移れる。
export function PaletteCards({ value, custom, label, hintId, groupRef, onChange }: {
  value: string;
  custom: readonly TerminalPalette[];
  label: string;
  hintId: string;
  groupRef: Ref<HTMLDivElement>;
  onChange: (name: string) => void;
}) {
  const t = useTranslate();
  const cards: PaletteCard[] = [
    ...custom.map((palette) => ({ name: palette.id, label: palette.name.trim() === "" ? t("terminal.customPaletteUntitled") : palette.name, custom: true })),
    { name: "", label: t("terminal.paletteFollowsTheme"), custom: false },
    ...palettes.map((palette) => ({ name: palette.name, label: palette.label, custom: false })),
  ];
  return (
    <div ref={groupRef} role="radiogroup" aria-label={label} aria-describedby={hintId} className={paletteCardGrid}>
      {cards.map((card) => (
        <label key={card.name} className="group/card min-w-0 cursor-pointer">
          <input type="radio" name="terminal-palette" value={card.name} checked={value === card.name}
            onChange={() => onChange(card.name)} className="peer sr-only" />
          <PaletteCardFace card={card} custom={custom} />
        </label>
      ))}
    </div>
  );
}

// PaletteCardFace は、カードの見た目。配色の属性をカード全体に当て、見本と色の帯はその配色の色で描く。名前と枠は
// 画面のテーマの色のまま（配色が変えるのはターミナルの色の変数だけ）。見本の行は、スマホの幅 360px の2列のカードに
// 収まるよう、17字までにする。
function PaletteCardFace({ card, custom }: { card: PaletteCard; custom: readonly TerminalPalette[] }) {
  const t = useTranslate();
  const attributes = paletteAttributes(card.name, custom);
  return (
    <span
      {...(attributes["data-term-palette"] === undefined ? {} : { "data-term-palette": attributes["data-term-palette"] })}
      style={attributes.style}
      className="flex h-full flex-col gap-2 rounded-inset border border-line bg-card p-1.5 transition-colors hover:border-control-line peer-checked:border-accent peer-checked:ring-1 peer-checked:ring-accent peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent"
    >
      <span aria-hidden="true" data-palette-sample="" className="flex flex-col overflow-hidden whitespace-nowrap rounded-sm bg-term-bg px-2 py-2 ring-1 ring-line ring-inset font-mono text-2xs leading-normal"
        style={{ color: "var(--ui-term-fg)" }}>
        <span><span style={{ color: "var(--ui-term-green)" }}>~/src</span> <span style={{ color: "var(--ui-term-blue)" }}>main</span></span>
        <span><span style={{ color: "var(--ui-term-cyan)" }}>$</span> git diff --stat</span>
        <span>app.ts | 5 <span style={{ color: "var(--ui-term-green)" }}>+++</span><span style={{ color: "var(--ui-term-red)" }}>--</span></span>
      </span>
      <span className="flex min-w-0 items-center justify-between gap-1.5 px-1">
        {/* 長い名前（「Follow the application theme」、80字までの自作の名前）は2行まで折り返し、その先を「…」にする。 */}
        <span className="line-clamp-2 min-w-0 break-words text-ui text-ink-muted group-has-[:checked]/card:font-medium group-has-[:checked]/card:text-ink">{card.label}</span>
        {card.custom ? <span className={tagClass("accent")}>{t("terminal.customPaletteBadge")}</span> : null}
      </span>
      <span aria-hidden="true" className="mt-auto flex gap-0.5 px-1 pb-1">
        {normalColorKeys.map((key) => (
          <span key={key} className="h-1 flex-1 rounded-full" style={{ background: `var(${paletteColorProperty(key)})` }} />
        ))}
      </span>
    </span>
  );
}
