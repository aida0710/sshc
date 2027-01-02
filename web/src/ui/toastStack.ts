import { createContext, useContext } from "react";

// NoticeStacks は、操作の付いた知らせ（閉じたセッションの［取り消す］、転送して開いたリンクなど）を積む場所である。
// bottom は画面の下の知らせの領域（ToastProvider）で、短い知らせの上に積む。top はスマホの組み方でだけ置く、上の
// バーのすぐ下の領域である。navigation は、スマホの組み方で引き出したナビゲーションの中の領域で、開いているあいだだけある。
// どれも、1つの場所に積むので、知らせが2つ同時に出ても重ならない。offerNavigation は、ナビゲーションが自分の領域を渡す。
export type NoticeStacks = {
  bottom: HTMLElement | null;
  top: HTMLElement | null;
  navigation: HTMLElement | null;
  offerNavigation: (stack: HTMLElement | null) => void;
};

// ToastStackContext は、知らせを積む場所である。ToastProvider の外（部品だけを描くテスト）では、どちらも null。
export const ToastStackContext = createContext<NoticeStacks>({ bottom: null, top: null, navigation: null, offerNavigation: () => {} });

// useNoticeStacks は、知らせを積む場所を返す。
export function useNoticeStacks(): NoticeStacks {
  return useContext(ToastStackContext);
}
