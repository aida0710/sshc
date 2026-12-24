import type { Page } from "@playwright/test";

type Point = { x: number; y: number };

// Stroke は、1本の指の動きである。from から to まで、steps 回に分けて動かす。afterEachMove を渡すと、指が1回動く
// たびにそれを待つ。
type Stroke = { from: Point; to: Point; steps: number; afterEachMove?: () => Promise<void> };

// defaultSteps は、指の動きを分ける数。速く払った指が画面に残す点の数に近い。
const defaultSteps = 12;

// swipe は、1本の指を画面の上で動かす。本物のタッチのイベントを、指の動きのように小刻みに送る。
export function swipe(page: Page, from: Point, to: Point): Promise<void> {
  return swipeInSteps(page, { from, to, steps: defaultSteps });
}

// swipeInSteps は、動かす回数と、1回ごとに待つものを決めて、swipe と同じく指を動かす。画面が1回ずつ描くのを待って
// 動かすときに使う。
export async function swipeInSteps(page: Page, { from, to, steps, afterEachMove }: Stroke): Promise<void> {
  const client = await page.context().newCDPSession(page);
  await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
  for (let step = 1; step <= steps; step += 1) {
    const point = { x: from.x + ((to.x - from.x) * step) / steps, y: from.y + ((to.y - from.y) * step) / steps };
    await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [point] });
    await afterEachMove?.();
  }
  await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await client.detach();
}
