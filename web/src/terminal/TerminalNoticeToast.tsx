import { createPortal } from "react-dom";
import { Presence } from "../ui/Presence";
import { ToastMessage } from "../ui/ToastMessage";
import { toastVisibleMs } from "../ui/ToastProvider";
import { useNoticeStacks } from "../ui/toastStack";
import { mobileViewportQuery, useMediaQuery } from "../ui/useMediaQuery";

// TerminalNoticeToast は、ターミナルの短い知らせ（コピーした、貼り付けを断られたなど）を出す。PC の組み方では、
// 画面の右下の知らせの並び（ToastProvider）に積み、ほかの知らせと重ならないようにする。スマホの組み方と、
// 並びの無い所（部品だけを描くテスト）では、ターミナルの右下に出す。notice が "" なら、消える動きのあとに消える。
export function TerminalNoticeToast({ notice }: { notice: string }) {
  const stack = useNoticeStacks().bottom;
  const phone = useMediaQuery(mobileViewportQuery);
  const stacked = !phone && stack !== null;
  // 文が替わると消す時計を数え直すので、残り時間の帯も文ごとに描き直す。
  const countdown = { remainingMs: toastVisibleMs, turn: notice };
  const shown = (
    <Presence>
      {notice === "" ? null : stacked ? (
        // 並びそのものが読み上げの領域（role="status"）なので、知らせには付けない。
        <ToastMessage className="max-w-md" countdown={countdown}>{notice}</ToastMessage>
      ) : (
        <ToastMessage role="status" className="absolute bottom-3 right-3 z-20 max-w-[min(24rem,calc(100%-1.5rem))]" countdown={countdown}>
          {notice}
        </ToastMessage>
      )}
    </Presence>
  );
  return stacked ? createPortal(shown, stack) : shown;
}
