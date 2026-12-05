import type { TerminalStream } from "./stream";

// ConversationWatch は、ターミナルのストリームで、会話が変わったことの知らせを受け取る口である。チャットは会話を
// 決まった間隔で聞き直す代わりに、知らせを受けたときだけ読み直す。
export type ConversationWatch = {
  // watch は、知らせを onChanged で受け取り始める。返す関数でやめる。受け取るのは1か所だけである。
  watch: (onChanged: (watched: boolean) => void) => () => void;
  // attached は、新しいストリームが付いたときに呼ぶ。見ているあいだなら、新しいストリームでも頼み直す。
  attached: () => void;
  // received は、エンジンからの知らせを渡す。
  received: (watched: boolean) => void;
  // closed は、ストリームが切れたときに呼ぶ。付け直すまで知らせは来ないので、受け手には見ていないと伝える。
  closed: () => void;
};

export function createConversationWatch(currentStream: () => TerminalStream | null): ConversationWatch {
  let onChanged: ((watched: boolean) => void) | null = null;
  return {
    watch: (listener) => {
      onChanged = listener;
      currentStream()?.watchConversation(true);
      return () => {
        if (onChanged !== listener) return;
        onChanged = null;
        currentStream()?.watchConversation(false);
      };
    },
    attached: () => {
      if (onChanged !== null) currentStream()?.watchConversation(true);
    },
    received: (watched) => onChanged?.(watched),
    closed: () => onChanged?.(false),
  };
}
