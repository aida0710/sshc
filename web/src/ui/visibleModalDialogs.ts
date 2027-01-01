import { isElementVisible } from "./elementVisibility";

// visibleModalDialogs は、画面に出ている、後ろを操作させないダイアログを返す。隠した区画のダイアログは、戻ったときに
// 続けられるよう DOM に残るので、出ているものだけを数える。
export function visibleModalDialogs(): Element[] {
  return [...document.querySelectorAll('[role="dialog"][aria-modal="true"], dialog[open]')].filter(isElementVisible);
}
