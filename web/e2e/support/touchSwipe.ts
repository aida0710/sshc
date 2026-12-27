import type { Page } from "@playwright/test";

type Point = { x: number; y: number };

// Stroke は、1本の指の動きである。from から to まで、steps 回に分けて動かす。afterEachMove を渡すと、指が1回動く
// たびにそれを待つ。
type Stroke = { from: Point; to: Point; steps: number; afterEachMove?: () => Promise<void> };

// defaultSteps は、指の動きを分ける数。速く払った指が画面に残す点の数に近い。
const defaultSteps = 12;

function pointsAlong({ from, to, steps }: Pick<Stroke, "from" | "to" | "steps">): Point[] {
  return Array.from({ length: steps }, (_, index) => {
    const share = (index + 1) / steps;
    return { x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share };
  });
}

// swipe は、1本の指を画面の上で動かす。本物のタッチのイベントを、指の動きのように小刻みに送る。
export function swipe(page: Page, from: Point, to: Point): Promise<void> {
  return swipeInSteps(page, { from, to, steps: defaultSteps });
}

// swipeInSteps は、動かす回数と、1回ごとに待つものを決めて、swipe と同じく指を動かす。画面が1回ずつ描くのを待って
// 動かすときに使う。
export async function swipeInSteps(page: Page, { from, to, steps, afterEachMove }: Stroke): Promise<void> {
  const client = await page.context().newCDPSession(page);
  await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
  for (const point of pointsAlong({ from, to, steps })) {
    await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [point] });
    await afterEachMove?.();
  }
  await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await client.detach();
}

// swipeThenTap は、指を from から to へ動かして離し、すぐ tapAt を押す。離したあとの動きが終わる前に押せるように、
// ブラウザの返事を1回ごとには待たない。
export async function swipeThenTap(page: Page, { from, to, tapAt }: { from: Point; to: Point; tapAt: Point }): Promise<void> {
  const client = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", touchPoints: Point[]) => client.send("Input.dispatchTouchEvent", { type, touchPoints });
  await Promise.all([
    send("touchStart", [from]),
    ...pointsAlong({ from, to, steps: defaultSteps }).map((point) => send("touchMove", [point])),
    send("touchEnd", []),
    send("touchStart", [tapAt]),
    send("touchEnd", []),
  ]);
  await client.detach();
}
