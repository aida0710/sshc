import type { Terminal } from "@xterm/xterm";
import { useCallback, useLayoutEffect, useRef, type FocusEvent, type RefObject } from "react";

// TypingPlace は、打った文字を受け取る場所（ターミナルか、チャットの入力欄）へのフォーカスの移し方である。
export type TypingPlace = {
  // chatField は、チャットの入力欄である。チャットを出していなければ null。
  chatField: RefObject<HTMLTextAreaElement | null>;
  // focus は、いま見えている打つ場所にフォーカスする。チャットだけを出していればチャットの入力欄、ほかはターミナルである。
  focus: () => void;
  // focusChatField は、横並びでも、チャットの入力欄にフォーカスする。チャットの中で操作したあとに使う。
  focusChatField: () => void;
  // focusLastUsed は、横並びなら、最後にフォーカスのあったほうにフォーカスする。ほかは focus と同じである。
  focusLastUsed: () => void;
  // rememberFocused は、focusLastUsed のために、ターミナルの画面の中で移ったフォーカスを受け取る。
  rememberFocused: (event: FocusEvent) => void;
};

// useTypingPlace は、フォーカスを、見えている打つ場所に置く。チャットの後ろのターミナルに打った文字は、どこにも見えず、
// 数字は許可の確認への答えになる。
export function useTypingPlace({ terminal, chatCoversTerminal, active, touch }: {
  terminal: RefObject<Terminal | null>;
  chatCoversTerminal: boolean;
  // active は、ユーザーが作業しているペインかである。
  active: boolean;
  // touch は、タッチの画面かである。フォーカスするとキーボードが上がるので、どこにもフォーカスしない。
  touch: boolean;
}): TypingPlace {
  const chatField = useRef<HTMLTextAreaElement>(null);
  const live = useRef({ chatCoversTerminal, active, touch });
  live.current = { chatCoversTerminal, active, touch };

  const focusChatField = useCallback(() => {
    if (!live.current.touch) chatField.current?.focus();
  }, []);
  const focus = useCallback(() => {
    if (live.current.touch) return;
    if (live.current.chatCoversTerminal) chatField.current?.focus();
    else terminal.current?.focus();
  }, [terminal]);

  const chatUsedLast = useRef(false);
  const rememberFocused = useCallback(({ target }: FocusEvent) => {
    if (target === chatField.current) chatUsedLast.current = true;
    else if (target === terminal.current?.textarea) chatUsedLast.current = false;
  }, [terminal]);
  const focusLastUsed = useCallback(() => {
    if (chatUsedLast.current && chatField.current !== null) focusChatField();
    else focus();
  }, [focus, focusChatField]);

  // チャットがターミナルを覆う、またはターミナルに戻ると、それまで打っていた側は隠れるか無くなる。そこにあった
  // フォーカスだけを、見えている側へ移す。見出しのボタンや、サイドバーの名前の欄からは取らない。
  const covered = useRef(chatCoversTerminal);
  useLayoutEffect(() => {
    if (covered.current === chatCoversTerminal) return;
    covered.current = chatCoversTerminal;
    if (!live.current.active) return;
    const focused = document.activeElement;
    if (focused === null || focused === document.body || focused.closest("[inert]") !== null) focus();
  }, [chatCoversTerminal, focus]);

  return { chatField, focus, focusChatField, focusLastUsed, rememberFocused };
}
