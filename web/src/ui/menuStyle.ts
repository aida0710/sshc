import { floatingCard } from "./floatingCard";

// メニューの見た目（浮かべる枠と項目）。AnchoredMenu・MenuSheet・MenuItems と、ターミナルのリンクの行き先
// （TerminalLinkPopover）が使い、どれを開いても同じに見えるようにする。

// menuSurface is the panel. The caller adds where it sits and how wide it is.
export const menuSurface = `${floatingCard} p-1 [overflow-wrap:break-word]`;

// Every item's size, hover and focus. Items are taller on touch layouts, where they are tapped. The
// horizontal padding is left to each kind of item. A disabled item takes index.css's look for :disabled.
const itemBase = "min-h-10 w-full rounded-md py-2 text-left text-sm hover:bg-hover focus:bg-select-fill desktop-layout:min-h-0";

// menuItemClass is one item.
export function menuItemClass(tone?: "danger"): string {
  return `block px-3 ${itemBase} ${tone === "danger" ? "text-danger" : "text-ink"}`;
}

// menuChoiceItemClass is an item that is on or off (menuitemcheckbox, menuitemradio): its name, then its
// mark on the right. indent sets a choice under the one it belongs to.
export function menuChoiceItemClass({ indent = false }: { indent?: boolean } = {}): string {
  return `flex items-center justify-between gap-3 pr-3 ${indent ? "pl-7" : "pl-3"} ${itemBase} text-ink`;
}

// menuSheetItems は、シート（MenuSheet）に並べた項目の見た目で、シートの項目の枠に付ける。項目の部品（MenuItems）は、
// どちらのメニューに描かれるかを知らないので、枠の側から変える。指で押すので、高さは 48px、字は 16px にする
// （高さの ! は、index.css がスマホのボタンに付ける 44px に勝つため）。
// 開いたときにフォーカスを置く先頭の項目は、キーボードで開いたときだけ塗る。指で開いたときは、選んである項目に見える。
export const menuSheetItems = "[&_[role^=menuitem]]:min-h-12! [&_[role^=menuitem]]:text-base [&_[role^=menuitem]:focus:not(:focus-visible)]:bg-transparent";

// menuGroupClass sets a group of items apart from those above it, under menuGroupHeadingClass.
export const menuGroupClass = "mt-1 border-t border-line pt-1";
export const menuGroupHeadingClass = "px-3 py-1 text-2xs text-ink-faint";
