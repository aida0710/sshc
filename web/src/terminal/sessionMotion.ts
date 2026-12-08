// SessionMotion は、閉じる・戻るときにセッションの行とペインに付ける動きである。closing は閉じる操作を送る前に
// 畳む・薄くする動き、restored は戻ったときに広げる・浮かべる動き。描き方は index.css の [data-session-motion]。
export type SessionMotion = "closing" | "restored";

// sessionMotionAttributes は、行とペインに付ける印である。動きを待つ処理（sessionMotionsSettled）が、この印から
// 要素を探す。閉じている途中の行とペインは、押す・フォーカスの対象から外す（閉じる要求を送る前に畳んでいるため）。
export function sessionMotionAttributes(sessionId: string, motion: SessionMotion | undefined) {
  if (motion === undefined) return {};
  return { "data-session-motion": motion, "data-motion-session": sessionId, ...(motion === "closing" ? { inert: true } : {}) };
}

// sessionMotionsSettled は、sessionId の行とペインの motion の動きが終わるのを待つ。印を付けた描画のあとに呼ぶ。
// getAnimations はスタイルを計算し直すので、印で始まった遷移も拾う。要素そのものの動きだけを見る（中のターミナルの
// カーソルの点滅のような終わらない動きは待たない）。見えていないタブでは動きが進まないので待たない。
export async function sessionMotionsSettled(sessionId: string, motion: SessionMotion): Promise<void> {
  if (document.hidden) return;
  const motions = [...document.querySelectorAll<HTMLElement>(`[data-session-motion="${motion}"]`)]
    .filter((element) => element.dataset.motionSession === sessionId)
    .flatMap((element) => (typeof element.getAnimations === "function" ? element.getAnimations() : []))
    .filter((motion) => motion.effect?.getComputedTiming().endTime !== Infinity);
  await Promise.allSettled(motions.map((motion) => motion.finished));
}
