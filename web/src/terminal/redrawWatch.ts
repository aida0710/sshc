import type { Terminal } from "@xterm/xterm";
import { watchRedraws } from "./screenWaits";

// RedrawWatch は、ターミナルが出力を描くたびの知らせである。ターミナルを組み立てる前から受け取り始められ、
// 組み立て直しても、新しいターミナルの知らせに続く。
export type RedrawWatch = {
  // watch は、描くたびに onRedrawn を呼ぶ。返す関数で止める。
  watch: (onRedrawn: () => void) => () => void;
  // follow は、組み立てたターミナルの知らせを流す。返す関数は、そのターミナルを片付けるときに呼ぶ。
  follow: (view: Pick<Terminal, "onWriteParsed" | "buffer" | "rows">) => () => void;
};

export function createRedrawWatch(): RedrawWatch {
  const watchers = new Set<() => void>();
  return {
    watch: (onRedrawn) => {
      watchers.add(onRedrawn);
      return () => { watchers.delete(onRedrawn); };
    },
    follow: (view) => watchRedraws(view, () => {
      for (const onRedrawn of watchers) onRedrawn();
    }),
  };
}
