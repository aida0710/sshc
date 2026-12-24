import type { RefCallback } from "react";
import { localStorageKeys } from "../ui/browserStorageKeys";
import type { ColumnWidth } from "../ui/useColumnWidth";
import { useAttachedElementWidth } from "../ui/useElementWidth";
import { mobileViewportQuery, useMediaQuery } from "../ui/useMediaQuery";

// The design's width for the connection list; the groups sit beside the card, outside it. The editor keeps the rest.
export const connectionListWidth: ColumnWidth = { key: localStorageKeys.connectionListWidth, fallback: 300, minimum: 256, maximum: 720 };

// editorPaneMinimum は、編集画面の枠（左右の余白を含む）がこれより狭いと、いちばん長い選択肢（英語の263px）の字が欄に
// 収まらない幅である。選択肢の文を変えたときは、e2e/connection-choice-fit.spec.ts で確かめる。
const editorPaneMinimum = 316;

// ConnectionColumns は、一覧と、右側（接続先やグループの編集）を、並べるか、1つずつ出すかである。
export type ConnectionColumns = {
  // phone は、スマホの組み方かである。いつも1つずつ出す。
  phone: boolean;
  // narrow は、PC の組み方で、並べると編集画面が狭すぎるかである。編集を開いているあいだだけ、一覧を隠す。
  narrow: boolean;
  // attach は、一覧と右側を並べる枠の ref に渡す。
  attach: RefCallback<HTMLElement>;
};

// useConnectionColumns は、ウィンドウの幅ではなく、並べる枠の幅で決める。サイドバーの幅は、ユーザーが変えられるためである。
// 一覧は既定の幅で数える。ユーザーが広げた幅で数えると、広げている途中で、つかんでいる一覧が消える。
export function useConnectionColumns(): ConnectionColumns {
  const phone = useMediaQuery(mobileViewportQuery);
  const { width, attach } = useAttachedElementWidth();
  return { phone, narrow: !phone && width > 0 && width < connectionListWidth.fallback + editorPaneMinimum, attach };
}
