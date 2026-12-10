// SessionMotion は、閉じたセッションが戻ったときに、行とペインに付ける動きである。行を広げ、ペインを浮かべる。
// 描き方は index.css の [data-session-motion]。閉じるときは動かさず、すぐ消す。
export type SessionMotion = "restored";

// sessionMotionAttributes は、行とペインに付ける印である。動きを待つ処理（sessionMotionsSettled）が、この印から
// 要素を探す。
export function sessionMotionAttributes(sessionId: string, motion: SessionMotion | undefined) {
  if (motion === undefined) return {};
  return { "data-session-motion": motion, "data-motion-session": sessionId };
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
