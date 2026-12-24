import { useMemo, useRef } from "react";
import { useTranslate } from "../i18n/context";
import { compareText } from "../ui/compareText";
import { control } from "../ui/form";
import { Icon } from "../ui/icons";
import { asciiTextEntry } from "../ui/softKeyboard";
import { scrollFade, useScrollGoesOn } from "../ui/useScrollGoesOn";

// quietAction は、枠も地も無い文字だけのボタンである。行の端の補助の操作に使う。
const quietAction =
  "h-8 whitespace-nowrap rounded-md px-2 text-ui text-ink-muted transition-colors hover:bg-hover hover:text-ink";

// ConnectionChecklist は、操作の相手にする接続先を、いくつでもチェックで選ぶ欄。検索の欄、選択中の件数、
// ［一致する項目を選択］［解除］の下に、接続先を名前順に並べる。接続先が多くても、件数と、この欄の下に置く実行の
// ボタンが同じ画面に入るように、並びは高さを限って中でスクロールする。
export function ConnectionChecklist({ aliases, selected, query, searchLabel, searchPlaceholder, emptyHint, disabled, onSelectedChange, onQueryChange }: {
  // aliases は、選べる接続先の全部。
  aliases: readonly string[];
  selected: readonly string[];
  query: string;
  searchLabel: string;
  searchPlaceholder: string;
  // emptyHint は、選べる接続先が1件も無いときに並びの代わりに出す文。
  emptyHint: string;
  disabled: boolean;
  onSelectedChange: (aliases: string[]) => void;
  onQueryChange: (query: string) => void;
}) {
  const t = useTranslate();
  const list = useRef<HTMLDivElement>(null);
  const listGoesOn = useScrollGoesOn(list, "bottom");
  const choices = useMemo(() => [...new Set(aliases.filter((alias) => alias !== ""))].sort(compareText), [aliases]);
  const searched = query.trim().toLocaleLowerCase();
  const matching = searched === "" ? choices : choices.filter((alias) => alias.toLocaleLowerCase().includes(searched));

  function toggle(alias: string) {
    onSelectedChange(selected.includes(alias) ? selected.filter((item) => item !== alias) : [...selected, alias]);
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="relative block w-full sm:w-80">
          <Icon name="search" className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-faint" />
          <input {...asciiTextEntry}
            type="search"
            aria-label={searchLabel}
            value={query}
            disabled={disabled}
            placeholder={searchPlaceholder}
            onChange={(event) => onQueryChange(event.target.value)}
            className={`${control} pl-8`}
          />
        </span>
        {choices.length === 0 ? null : (
          <div className="ml-auto flex flex-wrap items-center gap-1">
            <span aria-live="polite" className="mr-1 text-xs text-ink-muted">
              {t("connectionChecklist.selected", { count: selected.length })}
            </span>
            <button
              type="button"
              disabled={disabled || matching.length === 0}
              onClick={() => onSelectedChange([...new Set([...selected, ...matching])])}
              className={quietAction}
            >
              {t("connectionChecklist.selectMatches")}
            </button>
            <button
              type="button"
              disabled={disabled || selected.length === 0}
              onClick={() => {
                onSelectedChange([]);
                onQueryChange("");
              }}
              className={quietAction}
            >
              {t("connectionChecklist.clear")}
            </button>
          </div>
        )}
      </div>
      {choices.length === 0 ? (
        <p className="text-xs text-ink-faint">{emptyHint}</p>
      ) : matching.length === 0 ? (
        <p className="text-xs text-ink-faint">{t("connectionChecklist.noMatches")}</p>
      ) : (
        // -m-1とp-1で、フォーカスの枠がスクロールする箱の端で切れないだけの余白を取る。
        <div
          ref={list}
          role="group"
          aria-label={t("connectionChecklist.choices")}
          className={`-m-1 grid max-h-[40dvh] grid-cols-1 items-start gap-x-4 gap-y-1 overflow-y-auto p-1 sm:grid-cols-3 sm:gap-y-2 ${listGoesOn ? scrollFade.bottom : ""}`}
        >
          {matching.map((alias) => (
            // 長い名前は折り返すので、チェックボックスは行の中央ではなく、名前の1行目にそろえる。
            <label key={alias} className="grid min-w-0 cursor-pointer grid-cols-[auto_minmax(0,1fr)] content-center items-start gap-2">
              <input
                type="checkbox"
                className="size-4 shrink-0 accent-accent"
                checked={selected.includes(alias)}
                disabled={disabled}
                onChange={() => toggle(alias)}
              />
              <span className="min-w-0 font-name text-xs text-ink [overflow-wrap:anywhere]">{alias}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
