import type { ReactNode } from "react";

// PromptHeadingMark は、返事を待っているカードの見出しの先頭に置く点である。カードの中で注意の色を使うのは、
// この点と縁だけにする。見出しが折り返しても1行目の真ん中に来るよう、1行の高さの箱に入れて行の上端にそろえる。
export function PromptHeadingMark() {
  return (
    <span aria-hidden="true" className="mr-2 inline-flex h-[1lh] items-center align-top">
      <span className="size-2 rounded-full bg-notice-ink" />
    </span>
  );
}

export function PromptHeading({ children }: { children: ReactNode }) {
  return <p className="text-ui font-semibold text-ink"><PromptHeadingMark />{children}</p>;
}
