import { createContext } from "react";

export type ToastTone = "neutral" | "success";

// toastVisibleMs は、短い知らせを出しておく長さ。一行の知らせを読み切れて、居座らない長さにした。
export const toastVisibleMs = 2500;

// ShowToast は、画面の下に短い知らせを一つ出す。前の知らせが残っていれば置き換える。key を付けると、同じ key の知らせが
// 出ているあいだは、その知らせの文を替え、消えるまでの時間を数え直す。出る動きはもう一度付けない。続いて起きたことを
// 1つの知らせで数え直すため（「4件のアップロードが完了しました」）。
export type ShowToast = (message: string, options?: { tone?: ToastTone; key?: string }) => void;

export const ToastContext = createContext<ShowToast | null>(null);
