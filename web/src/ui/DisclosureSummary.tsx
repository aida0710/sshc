import type { ReactNode } from "react";
import { DisclosureChevron } from "./DisclosureChevron";

// DisclosureSummary は、<details> の見出しである。ブラウザが出す三角の印を消し、ほかの開閉と
// 同じ lucide の印（DisclosureChevron）を先頭に出す。見出しの文字の色は置く場所ごとに違う
// （注意の黄色など）ので、載せたときは文字ではなく印の色だけを変えて、開閉できると示す。
//
// wraps は、名前とバージョンのように並べた文が、狭い画面で折り返す見出しに付ける。折り返しは印の右の列の中だけで
// 起こし、印は1行目の左に残す。印の箱を見出しの1行の高さ（1lh）にして、印を1行目の真ん中に描く。
export function DisclosureSummary({ className = "", wraps = false, children }: { className?: string; wraps?: boolean; children: ReactNode }) {
  return (
    <summary className={`flex cursor-pointer list-none items-center gap-1.5 [&::-webkit-details-marker]:hidden hover:[&>svg]:text-accent ${className}`}>
      <DisclosureChevron className={wraps ? "h-[1lh] w-3.5 self-start" : "size-3.5"} />
      {wraps ? <span className="flex min-w-0 flex-wrap items-center gap-1.5">{children}</span> : children}
    </summary>
  );
}
