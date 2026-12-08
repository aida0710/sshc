import { useLayoutEffect, useMemo, useRef } from "react";
import { useReducedMotion } from "../theme/motionContext";
import { lightSprites, longestLight } from "./edgeLight";
import { edgePathKeyframes, edgePerimeter } from "./edgePath";
import { useLayoutSize } from "./useLayoutSize";

// 光が縁を1周する時間（ms）。
const lapMilliseconds = 4000;

// TravellingEdgeLight は、置いているあいだ縁を回り続ける光である（EdgeGlow の play="travel"）。radius は、光が
// なぞる縁の角丸（px）。
//
// 光は小さな粒を縁に沿って並べたもので、粒は transform だけで動かす。プログラムが作業しているあいだ出し続ける
// ので、線を毎コマ描き直す形にすると、そのあいだずっとメインスレッドを使う。粒の数は縁の長さに比例するので、
// 小さな部品にだけ置く。動きを減らす設定では、光は始まりの位置で止まる。
export function TravellingEdgeLight({ radius }: { radius: number }) {
  const frame = useRef<HTMLSpanElement>(null);
  // 光の通り道は、枠の配置の大きさから決める。画面に写る大きさで測ると、親が開く動きで拡大・縮小されている
  // あいだに置かれたとき、その途中の大きさの通り道になる。
  const { width, height } = useLayoutSize(frame);
  const reducedMotion = useReducedMotion();
  const sprites = useMemo(() => lightSprites(edgePerimeter({ width, height, radius })), [width, height, radius]);

  useLayoutEffect(() => {
    const target = frame.current;
    if (target === null || sprites.length === 0) return;
    const box = { width, height, radius };
    const keyframes = edgePathKeyframes(box);
    const perimeter = edgePerimeter(box);
    const animations = sprites.flatMap((sprite, index) => {
      // 始まりの時刻に、光の後ろの端が縁の始まり（上の辺の左端）に来る。jsdom は animate を持たない。
      const lapsAhead = longestLight / 200 + sprite.distance / perimeter;
      // motion-exempt: 回り続ける光の周期（lapMilliseconds）。繰り返す印の周期は、印の形と一緒に決めるので段階に入れない。
      const animation = target.children.item(index)?.animate?.(keyframes, { duration: lapMilliseconds, iterations: Infinity, iterationStart: lapsAhead - Math.floor(lapsAhead) });
      if (animation === undefined) return [];
      if (reducedMotion) animation.pause();
      return [animation];
    });
    return () => {
      for (const animation of animations) animation.cancel();
    };
  }, [sprites, width, height, radius, reducedMotion]);

  return (
    <span ref={frame} className="sshc-edge-glow-sprites">
      {sprites.map((sprite) => (
        <i key={`${sprite.width}:${sprite.distance}`}
          style={{ width: sprite.width, height: sprite.height, left: -sprite.width / 2, top: -sprite.height / 2, background: sprite.background }} />
      ))}
    </span>
  );
}
