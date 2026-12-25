import { useContext, useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import type { FloatNoticePlacement } from "./floatNoticePlacement";
import { newVelocityTracker, type VelocityTracker } from "./pointerVelocity";
import { PresenceExitingContext } from "./presenceExiting";
import { rubberBand, rubberBandSlope } from "./rubberBand";
import { runSpring, type SpringRun } from "./spring";
import { strokeCarriesOn } from "./strokeCarriesOn";
import { swipeDirection } from "./swipeDirection";

// この距離（px）より遠くで離すと消す。親指を軽く動かして届き、触れただけの指のぶれでは届かない長さ。
const awayDistance = 48;
// 短くても、この速さ（px/ミリ秒）で払えば消す。ナビゲーションの引き出しと同じ速さにした。
const flickSpeed = 0.35;
// 払った知らせは、離した所から自分の大きさにこの長さ（px）を足した先まで進みながら薄くなる。
const awayMargin = 24;
// 進む先までのこの割合を過ぎた知らせは、もう見えない。ばねが止まり切るのを待たずに消し、下の知らせを早く詰める。
const goneShare = 0.95;

type Axis = "across" | "upDown";

// Stroke は、知らせに触れている1本の指の動きである。
type Stroke = {
  // axis は、動かす向き。向きが決まるまでは null で、知らせは動かない。
  axis: Axis | null;
  // startX と startY は、知らせが指に付いて動き始めた点。
  startX: number;
  startY: number;
  // base は、指が付いたときの知らせのずれ。ばねで動いている途中をつかむと、その位置から始まる。
  base: number;
  // pulled は、指が知らせを引いた長さ（base を含む）。消せない向きでは、知らせはこれより短くしか動かない。
  pulled: number;
  tracker: VelocityTracker;
};

// Settling は、離した知らせを動かしているばねである。
type Settling = { axis: Axis; run: SpringRun };

// useSwipeAway は、浮かべた知らせを指で払って消せるようにする。左右と、知らせを積んだ端の側（下に積んだ知らせは下、上なら
// 上）へ払える。反対の側へは、少しだけ付いてきて戻る。触れているあいだは指に1対1で付け、離すと指の速さのまま進んで
// 消えるか、元の位置へ戻る。動いている途中の知らせも、もう一度つかめる。
//
// ずらす量は transform に書く。出入りの動き（index.css の .sshc-float-notice）は translate を使うので、出てくる途中でも
// 指に付いてくる。
export function useSwipeAway({ frame, enabled, placement, turn, onAway }: {
  frame: RefObject<HTMLElement | null>;
  enabled: boolean;
  placement: FloatNoticePlacement;
  // turn は、知らせの中身が替わると替わる値である。払った知らせが消える前に替われば、新しい中身を元の位置で見せる。
  turn: number | string;
  onAway: () => void;
}) {
  const exiting = useContext(PresenceExitingContext);
  // 呼び手は描くたびに新しい関数を渡してよい。関数が替わっただけで、動いている知らせを止めない。
  const away = useRef(onAway);
  away.current = onAway;
  const putBack = useRef<() => void>(() => undefined);

  useEffect(() => {
    const element = frame.current;
    if (!enabled || element === null) return;
    const awaySide = placement === "top" ? -1 : 1;
    let stroke: Stroke | null = null;
    let settling: Settling | null = null;

    const awayFrom = (axis: Axis, pulled: number) => axis === "across" || Math.sign(pulled) === awaySide;
    // shownOffset は、指が pulled だけ引いたときに、知らせを描くずれである。
    const shownOffset = (axis: Axis, pulled: number) => awayFrom(axis, pulled) ? pulled : rubberBand(pulled, element.offsetHeight);

    function place(axis: Axis, offset: number) {
      element!.style.transition = "none";
      element!.style.transform = axis === "across" ? `translateX(${offset}px)` : `translateY(${offset}px)`;
    }

    function handBack() {
      settling?.run.stop();
      settling = null;
      element!.style.transition = "";
      element!.style.transform = "";
      element!.style.opacity = "";
    }

    function returnToPlace(axis: Axis, from: { offset: number; speed: number }) {
      const run = runSpring({
        from: from.offset,
        to: 0,
        velocity: from.speed,
        onFrame: (offset) => place(axis, offset),
        onRest: handBack,
        reducedMotion: document.documentElement.dataset.motion === "reduce",
      });
      settling = { axis, run };
    }

    function carryAway(axis: Axis, from: { offset: number; speed: number }) {
      const size = axis === "across" ? element!.offsetWidth : element!.offsetHeight;
      const travel = Math.sign(from.offset) * (size + awayMargin);
      let gone = false;
      const goAway = () => {
        if (gone) return;
        gone = true;
        settling?.run.stop();
        settling = null;
        // 消えるまでの短いあいだも、見えないままにする。
        element!.style.opacity = "0";
        away.current();
      };
      const run = runSpring({
        from: from.offset,
        to: from.offset + travel,
        velocity: from.speed,
        onFrame: (offset) => {
          const share = (offset - from.offset) / travel;
          place(axis, offset);
          element!.style.opacity = String(Math.min(1, Math.max(0, 1 - share)));
          if (share >= goneShare) goAway();
        },
        onRest: goAway,
        reducedMotion: document.documentElement.dataset.motion === "reduce",
      });
      if (!gone) settling = { axis, run };
    }

    function start(event: TouchEvent) {
      const touch = event.touches[0];
      // 2本目の指は、新しい動きにしない。
      if (stroke !== null || touch === undefined || event.touches.length > 1) return;
      const caught = settling === null ? null : { axis: settling.axis, offset: settling.run.stop() };
      settling = null;
      stroke = {
        axis: caught?.axis ?? null,
        startX: touch.clientX,
        startY: touch.clientY,
        base: caught?.offset ?? 0,
        pulled: caught?.offset ?? 0,
        tracker: newVelocityTracker(touch.clientX, touch.clientY, event.timeStamp),
      };
    }

    function move(event: TouchEvent) {
      const touch = event.touches[0];
      if (stroke === null || touch === undefined) return;
      stroke.tracker.move(touch.clientX, touch.clientY, event.timeStamp);
      if (stroke.axis === null) {
        const direction = swipeDirection(touch.clientX - stroke.startX, touch.clientY - stroke.startY);
        if (direction === "undecided") return;
        stroke.axis = direction === "sideways" ? "across" : "upDown";
        // 向きが決まった所から動かす。決まるまでの分をまとめて動かすと、小さい知らせが跳んで見える。
        stroke.startX = touch.clientX;
        stroke.startY = touch.clientY;
      }
      event.preventDefault();
      stroke.pulled = stroke.base + (stroke.axis === "across" ? touch.clientX - stroke.startX : touch.clientY - stroke.startY);
      element!.style.opacity = "";
      place(stroke.axis, shownOffset(stroke.axis, stroke.pulled));
    }

    function end(event: TouchEvent) {
      const finished = stroke;
      stroke = null;
      if (finished === null || finished.axis === null) return;
      // 払った指の下にあるボタンを押したことにしない。
      event.preventDefault();
      const { axis, pulled } = finished;
      const speed = finished.tracker.velocity(event.timeStamp)[axis === "across" ? "x" : "y"];
      const side = Math.sign(pulled);
      const from = {
        offset: shownOffset(axis, pulled),
        speed: awayFrom(axis, pulled) ? speed : speed * rubberBandSlope(pulled, element!.offsetHeight),
      };
      const goes = event.type === "touchend" && side !== 0 && awayFrom(axis, pulled)
        && strokeCarriesOn({ travelled: Math.abs(pulled), speed: speed * side }, { distance: awayDistance, flickSpeed });
      if (goes) carryAway(axis, from);
      else returnToPlace(axis, from);
    }

    putBack.current = () => {
      // 指が触れている知らせは、中身が替わっても指に付けたままにする。
      if (stroke === null) handBack();
    };
    element.addEventListener("touchstart", start, { passive: true });
    element.addEventListener("touchmove", move, { passive: false });
    element.addEventListener("touchend", end);
    element.addEventListener("touchcancel", end);
    return () => {
      putBack.current = () => undefined;
      element.removeEventListener("touchstart", start);
      element.removeEventListener("touchmove", move);
      element.removeEventListener("touchend", end);
      element.removeEventListener("touchcancel", end);
      handBack();
    };
  }, [enabled, frame, placement]);

  // 払って消した知らせが消え切る前に、次の知らせが同じ枠に出ることがある。見えない枠のまま残さない。
  useLayoutEffect(() => {
    if (!exiting) putBack.current();
  }, [exiting, turn]);
}
