import { createPortal } from "react-dom";
import { ExpiringToast } from "../ui/ExpiringToast";
import { Presence } from "../ui/Presence";
import { useNoticeStacks } from "../ui/toastStack";
import { mobileViewportQuery, useMediaQuery } from "../ui/useMediaQuery";

// TerminalNoticeToast は、ターミナルの短い知らせ（コピーした、貼り付けを断られたなど）を出す。PC の組み方では、
// 画面の右下の知らせの並び（ToastProvider）に積み、ほかの知らせと重ならないようにする。スマホの組み方と、
// 並びの無い所（部品だけを描くテスト）では、ターミナルの右下に出す。notice が "" なら、消える動きのあとに消える。
// 読める長さだけ出したら onExpire を呼ぶので、呼び手が notice を "" にする。
export function TerminalNoticeToast({ notice, onExpire }: { notice: string; onExpire: () => void }) {
  const stack = useNoticeStacks().bottom;
  const phone = useMediaQuery(mobileViewportQuery);
  const stacked = !phone && stack !== null;
  const shown = (
    <Presence>
      {notice === "" ? null : stacked ? (
        // 並びそのものが読み上げの領域（role="status"）なので、知らせには付けない。
        <ExpiringToast turn={notice} onExpire={onExpire} className="max-w-md">{notice}</ExpiringToast>
      ) : (
        <ExpiringToast turn={notice} onExpire={onExpire} role="status" className="absolute bottom-3 right-3 z-20 max-w-[min(24rem,calc(100%-1.5rem))]">
          {notice}
        </ExpiringToast>
      )}
    </Presence>
  );
  return stacked ? createPortal(shown, stack) : shown;
}
