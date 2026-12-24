import { useEffect, useState, type RefObject } from "react";
import { useTranslate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import type { TerminalNotice } from "./terminalNotice";

// questionOnlyInCard は、カードだけが言う問いである。ほかのカードと同じことは、読み上げの領域を持つ上の帯
// （TerminalStatusBanners）が言う。
function questionOnlyInCard(kind: TerminalNotice["kind"]): MessageKey | null {
  switch (kind) {
    case "password-save":
      return "terminal.noticeSavePassword";
    case "notification-permission":
      return "terminal.noticeNotificationPermission";
    case "host-key":
    case "resume-program":
      return null;
  }
}

// useCardAnnouncement は、フォーカスを取らずに出たカードの問いを返す。無ければ ""。読み上げの領域（aria-live）に
// 入れて、打つのを止めずに知らせる。フォーカスが移ったカードは、見出しがそのとき読まれるので、2度は言わない。
// shownCard は、いま出ているカードである。
export function useCardAnnouncement({ shownCard, cardFrameRef, active }: {
  shownCard: TerminalNotice | null;
  cardFrameRef: RefObject<HTMLElement | null>;
  // active は、ユーザーが作業しているペインかである。並べたペインのそれぞれが同じ問いを読むと、何度も聞こえる。
  active: boolean;
}): string {
  const t = useTranslate();
  const shownKey = shownCard?.key ?? null;
  // announcedKey は、読ませたカードの key である。読ませたあとは、カードが替わるまで中身を変えない。ペインを行き来する
  // たびに入れ直すと、同じ問いを何度も読む。
  const [announcedKey, setAnnouncedKey] = useState<string | null>(null);
  // カードがフォーカスを取るのは、これより先に走る子の effect（NoticeFrame）である。
  useEffect(() => {
    const cardFocused = cardFrameRef.current?.contains(document.activeElement) === true;
    setAnnouncedKey((announced) => announced === shownKey || (active && !cardFocused) ? shownKey : null);
  }, [active, cardFrameRef, shownKey]);
  if (shownCard === null || shownKey !== announcedKey) return "";
  const question = questionOnlyInCard(shownCard.kind);
  return question === null ? "" : t(question);
}
