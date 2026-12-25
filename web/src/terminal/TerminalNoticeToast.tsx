import { createPortal } from "react-dom";
import { FloatNotice } from "../ui/FloatNotice";
import { Presence } from "../ui/Presence";
import { toastVisibleMs } from "../ui/toastContext";
import { useNoticeStacks } from "../ui/toastStack";
import { mobileViewportQuery, useMediaQuery } from "../ui/useMediaQuery";

// TerminalNoticeToast は、ターミナルの短い知らせ（コピーした、貼り付けを断られたなど）を出す。PC の組み方では、
// 画面の右下の知らせの並び（ToastProvider）に積み、ほかの知らせと重ならないようにする。スマホの組み方と、並びの
// 無い所（部品だけを描くテスト）では、呼び手がこの部品を入れた並び（FloatNoticeStack）に積む。notice が "" なら、
// 消える動きのあとに消える。読める長さだけ出したら onExpire を呼ぶので、呼び手が notice を "" にする。
export function TerminalNoticeToast({ notice, onExpire }: { notice: string; onExpire: () => void }) {
  const stack = useNoticeStacks().bottom;
  const phone = useMediaQuery(mobileViewportQuery);
  const pageStack = phone ? null : stack;
  const shown = (
    <Presence>
      {notice === "" ? null : (
        // 画面の並びは、それ自体が読み上げの領域（role="status"）なので、知らせには付けない。
        <FloatNotice {...(pageStack === null ? { role: "status" } : {})} visibleMs={toastVisibleMs} turn={notice} onDismiss={onExpire}>{notice}</FloatNotice>
      )}
    </Presence>
  );
  return pageStack === null ? shown : createPortal(shown, pageStack);
}
