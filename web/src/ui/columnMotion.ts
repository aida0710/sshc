// 列を開け閉めする動きは、開いている割合を持つ CSS の変数を動かす（shell/navigation.css）。名前がこの形の変数の
// 動きを、列の動きとして数える。
const opennessProperty = /^--[a-z-]+-openness$/;

// columnMotionAround は、element を囲む列が開け閉めの途中なら、その動きが終わる Promise を返す。途中でなければ null。
// 途中でもう一度押されて動きが取り消されたときも終わるので、呼ぶ側は、終わったあとにもう一度確かめる。
export function columnMotionAround(element: Element): Promise<unknown> | null {
  for (let around = element.parentElement; around !== null; around = around.parentElement) {
    // テストの DOM には getAnimations が無い。
    const motion = around.getAnimations?.().find((each) => each instanceof CSSTransition && opennessProperty.test(each.transitionProperty));
    if (motion !== undefined) return motion.finished.catch(() => undefined);
  }
  return null;
}
