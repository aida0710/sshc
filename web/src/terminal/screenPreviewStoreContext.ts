import { createContext, useContext } from "react";
import type { ScreenPreviewStore } from "./screenPreviewStore";

// ターミナルの画面（TerminalScreen）が持つ、縮小画面の置き場を、中のターミナルへ渡す。
export const ScreenPreviewStoreContext = createContext<ScreenPreviewStore | null>(null);

// useScreenPreviewStore は、ターミナルの画面の置き場である。全体表示の無い所（単体のテスト）では null。
export function useScreenPreviewStore(): ScreenPreviewStore | null {
  return useContext(ScreenPreviewStoreContext);
}
