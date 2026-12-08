import { useSyncExternalStore } from "react";
import { isSoftKeyboardOpen } from "./softKeyboard";

// useSoftKeyboardOpen は、スマホのキーボードが開いているかである。useAppViewport が印を変えるたびに描き直す。
export function useSoftKeyboardOpen(): boolean {
  return useSyncExternalStore(watchKeyboard, isSoftKeyboardOpen, () => false);
}

function watchKeyboard(changed: () => void): () => void {
  const observer = new MutationObserver(changed);
  observer.observe(document.documentElement, { attributeFilter: ["data-keyboard-open"] });
  return () => observer.disconnect();
}
