import { useEffect, type ReactNode } from "react";
import { useTranslate } from "../i18n/context";
import { Presence } from "../ui/Presence";
import type { FontSizeTip as FontSizeTipState } from "./useFontSizeTip";

type Props = {
  tip: FontSizeTipState;
  // size は今のフォントサイズ、settingsSize は設定が決めた大きさである（どちらも CSS ピクセル）。
  size: number;
  settingsSize: number;
  onReset: () => void;
  // onMakeDefault は、今の大きさを設定の大きさにする（確かめてから保存する）。
  onMakeDefault: () => void;
};

// FontSizeTip は、ターミナルのフォントサイズを変えた直後に、今の大きさと、設定の大きさへ戻すボタンと、今の大きさを
// 設定の大きさにするボタンを右上に出す。設定の大きさと同じなら、どちらも要らないのでボタンは出さない。キーとピンチの
// どちらで変えても、変えられる範囲（fontSize.ts）は設定に保存できる範囲と同じなので、どの大きさでも保存できる。
export function FontSizeTip({ tip, size, settingsSize, onReset, onMakeDefault }: Props) {
  const t = useTranslate();
  const zoomed = size !== settingsSize;
  // 設定の大きさになってボタンが消えたら、ポインタが上にあっても消えるまでの時間を数え始める。ボタンが消えると
  // ティップが縮んでポインタの下から外れることがあるが、消えたボタンの上にあったポインタからは pointerleave が届かない。
  // ［リセット］を押したときも、ボタンに載せたまま Ctrl+0 を押したときも同じである。
  const { release } = tip;
  useEffect(() => {
    if (!zoomed) release();
  }, [zoomed, release]);
  return (
    <Presence>
      {!tip.shown ? null : (
        <div
          role="status"
          className={`absolute right-3 top-3 z-20 flex items-center gap-2 rounded-md border border-line bg-toolbar/95 py-1 pl-3 text-xs text-ink shadow-float ${zoomed ? "pr-1" : "pr-3"}`}
          onPointerEnter={tip.hold}
          onPointerLeave={tip.release}
        >
          <span className="py-1 font-mono tabular-nums">{t("terminal.fontSizeTipSize", { size })}</span>
          {!zoomed ? null : (
            <>
              <TipButton title={t("terminal.fontSizeTipResetTitle", { size: settingsSize })} onClick={onReset}>
                {t("terminal.fontSizeTipReset")}
              </TipButton>
              <TipButton onClick={onMakeDefault}>{t("terminal.fontSizeMakeDefault")}</TipButton>
            </>
          )}
        </div>
      )}
    </Presence>
  );
}

function TipButton({ title, onClick, children }: { title?: string; onClick: () => void; children: ReactNode }) {
  return (
    <button data-press-shrink=""
      type="button"
      className="whitespace-nowrap rounded-sm px-2 py-1 text-ink-muted hover:bg-hover hover:text-ink mobile-layout:min-h-11 mobile-layout:px-3"
      title={title}
      // 押してもフォーカスを取らない。ターミナルで打っている途中の人のキーの行き先を変えず、スマホでは
      // キーボードを開閉させない。
      onPointerDown={(event) => event.preventDefault()}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
