import { createContext, useContext } from "react";

// ToastStackContext は、画面の下の知らせを並べる場所（ToastProvider の領域）である。操作の付いた知らせ（閉じた
// セッションの［取り消す］など）はここへ出し、短い知らせと重ならずに上へ積む。
export const ToastStackContext = createContext<HTMLElement | null>(null);

// useToastStack は、知らせを並べる場所を返す。ToastProvider の外（部品だけを描くテスト）では null。
export function useToastStack(): HTMLElement | null {
  return useContext(ToastStackContext);
}
