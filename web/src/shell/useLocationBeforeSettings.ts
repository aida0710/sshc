import { useRef } from "react";
import type { BrowserLocation } from "../routing/useSectionRoute";
import { sectionPath, type Section } from "../routing/sectionRoute";

// useLocationBeforeSettings は、設定を開く前にいた画面の URL を返す関数を作る。設定の中でページを移っても変わらないので、
// サイドバーの［戻る］は、いくつページを見たあとでも元の画面に戻る（履歴の「戻る」は、見たページを1つずつ戻る）。
// 設定の URL から開き始めたときは Home にする。
export function useLocationBeforeSettings(location: BrowserLocation, section: Section | null): () => string {
  const before = useRef(sectionPath("Home"));
  if (section !== "Settings") before.current = `${location.pathname}${location.search}`;
  return () => before.current;
}
