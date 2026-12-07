import { useEffect, useState, type RefObject } from "react";
import { attachShortcuts } from "../keyconfig/attachShortcuts";
import { conversationFontSizeRange, standardConversationFontSize, type ConversationLook } from "./conversationLook";

// useConversationFontZoom は、チャットの中で押したフォントサイズのショートカット（既定は Ctrl と +・-・0）で、
// このチャットの文の大きさを変え、変えたあとの見た目を返す。ターミナルのフォントサイズのキーと同じく、変えるのは
// 開いているこのチャットだけで、設定には保存しない。設定の大きさ（look.fontSize）が変わったら、設定に戻す。
export function useConversationFontZoom({ panel, look, mobile }: { panel: RefObject<HTMLElement | null>; look: ConversationLook; mobile: boolean }): ConversationLook {
  const settingsSize = look.fontSize ?? standardConversationFontSize[mobile ? "mobile" : "desktop"];
  const [zoomedSize, setZoomedSize] = useState<number | null>(null);
  useEffect(() => setZoomedSize(null), [settingsSize]);

  useEffect(() => {
    const element = panel.current;
    if (element === null) return;
    const step = (pixels: number) => setZoomedSize((current) =>
      Math.min(conversationFontSizeRange.max, Math.max(conversationFontSizeRange.min, (current ?? settingsSize) + pixels)));
    return attachShortcuts(element, {
      increaseFontSize: () => step(1),
      decreaseFontSize: () => step(-1),
      resetFontSize: () => setZoomedSize(null),
    });
  }, [panel, settingsSize]);

  return zoomedSize === null ? look : { ...look, fontSize: zoomedSize };
}
