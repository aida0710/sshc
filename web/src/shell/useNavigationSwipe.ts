import { useEffect, useRef, type RefObject } from "react";
import { flushSync } from "react-dom";
import { newVelocityTracker, type VelocityTracker } from "../ui/pointerVelocity";
import { runSpring, type SpringRun } from "../ui/spring";
import { strokeCarriesOn } from "../ui/strokeCarriesOn";
import { swipeDirection } from "../ui/swipeDirection";
import { visibleModalDialogs } from "../ui/visibleModalDialogs";

// Letting go past this share of the panel's width keeps it where the finger took it.
const settleShare = 0.35;
// A flick this fast (px per ms) settles it the same way, however short it was.
const flickSpeed = 0.35;
// A finger that rests this long before it moves is pressing long to select text, not swiping. Android's
// long press takes 400 ms.
const longPressMillis = 400;
// 指を離したあとのばねの強さ（ui/spring.ts）。約4分の1秒で止まる。払って開くまでの時間には、指が動く時間も入るので、
// ばねの既定（約3分の1秒）では、ボタンで開くより遅く感じる。
const settleStiffness = 1000;

// Where a swipe must not start: text fields select by dragging, and anything that scrolls sideways needs the
// sideways swipe for itself. The terminal scrolls only up and down, so a sideways swipe over it is the
// navigation's; its text is selected with a long press, which longPressMillis leaves alone.
// data-owns-touch は、指の動きを自分で読む部品（キーバーのジョイスティック、払って消せる知らせ）に付ける。
const ownsTouchSelector = "input, textarea, select, [contenteditable='true'], [data-owns-touch]";

type Gesture = {
  // The panel the finger moves and the backdrop that darkens with it, taken when the finger goes down.
  panel: HTMLElement;
  backdrop: HTMLElement | null;
  opening: boolean;
  // Where the panel was when the finger took it: open, closed, or on its way, caught from the spring.
  base: number;
  // Where the panel is while it follows the finger, from 0 (open) to -width (closed).
  offset: number;
  startX: number;
  startY: number;
  startTime: number;
  dragging: boolean;
  width: number;
  // tracker follows the finger's speed, for a flick and for the spring that finishes the drag.
  tracker: VelocityTracker;
};

function scrollsSideways(element: Element): boolean {
  const overflow = getComputedStyle(element).overflowX;
  return (overflow === "auto" || overflow === "scroll") && element.scrollWidth > element.clientWidth + 1;
}

// A finger on selected text may be moving the selection's ends.
function onSelectedText(target: Element): boolean {
  const selection = target.ownerDocument.getSelection();
  if (selection === null || selection.isCollapsed) return false;
  for (let index = 0; index < selection.rangeCount; index += 1) {
    if (selection.getRangeAt(index).intersectsNode(target)) return true;
  }
  return false;
}

function ownsTheTouch(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest(ownsTouchSelector) !== null || onSelectedText(target)) return true;
  for (let element: Element | null = target; element !== null && element !== document.body; element = element.parentElement) {
    if (scrollsSideways(element)) return true;
  }
  return false;
}

// A dialog over the page takes every touch; swiping behind it must not move the navigation.
function dialogOpen(panel: HTMLElement): boolean {
  return visibleModalDialogs().some((dialog) => !panel.contains(dialog));
}

// 指がパネルを動かしているあいだと、ばねが残りを動かしているあいだは、位置を inline の transform に書く。止まったら
// スタイルシートに返す。そのときにはスタイルシートも同じ位置を言っている。
function placePanel(panel: HTMLElement, offset: number) {
  panel.dataset.navigationDragging = "";
  panel.style.transition = "none";
  panel.style.transform = `translateX(${offset}px)`;
}

// placeBackdrop darkens the page behind as far as the panel is out. Drawn from the panel's own place, the two
// cannot drift apart, also while the finger goes back and forth.
function placeBackdrop(backdrop: HTMLElement | null, offset: number, width: number) {
  if (backdrop === null) return;
  backdrop.style.transition = "none";
  backdrop.style.opacity = String(Math.min(1, Math.max(0, 1 + offset / width)));
}

// handBack gives the panel's and the backdrop's places back to the stylesheet, which draws them from the open state.
function handBack(panel: HTMLElement, backdrop: HTMLElement | null) {
  delete panel.dataset.navigationDragging;
  panel.style.transition = "";
  panel.style.transform = "";
  if (backdrop === null) return;
  backdrop.style.transition = "";
  backdrop.style.opacity = "";
}

// settlePanel は、指が離した所から止まる所まで、板をばねで動かす。speed は離したときの指の速さ（px/ミリ秒、右が正）で、
// ばねはこの速さから動き出す。
function settlePanel(
  { panel, backdrop }: { panel: HTMLElement; backdrop: HTMLElement | null },
  { open, offset, width, speed, onRest }: { open: boolean; offset: number; width: number; speed: number; onRest: () => void },
): SpringRun {
  return runSpring({
    from: offset,
    to: open ? 0 : -width,
    velocity: speed,
    stiffness: settleStiffness,
    // A fling fast enough to carry the panel past fully out stops it at the edge: there is nothing beyond it.
    onFrame: (position) => {
      const shown = Math.min(0, Math.max(-width, position));
      placePanel(panel, shown);
      placeBackdrop(backdrop, shown, width);
    },
    onRest,
    reducedMotion: document.documentElement.dataset.motion === "reduce",
  });
}

// useNavigationSwipe lets a phone open the navigation with a swipe to the right anywhere on the page and
// close it with a swipe to the left, the panel following the finger and the backdrop darkening with it. Let go,
// the panel carries on at the finger's speed to where it settles; a finger can catch it on the way. It does not
// wait at the screen's left edge, where Android and iOS take the swipe as Back.
export function useNavigationSwipe({ enabled, open, panelRef, backdropRef, onOpenChange }: {
  enabled: boolean;
  open: boolean;
  panelRef: RefObject<HTMLElement | null>;
  // backdropRef is the page's backdrop behind the open panel.
  backdropRef: RefObject<HTMLElement | null>;
  onOpenChange: (open: boolean) => void;
}) {
  const openRef = useRef(open);
  useEffect(() => {
    openRef.current = open;
  }, [open]);
  // Kept in a ref, so that a new function from a render does not take down a spring that is running.
  const onOpenChangeRef = useRef(onOpenChange);
  useEffect(() => {
    onOpenChangeRef.current = onOpenChange;
  }, [onOpenChange]);

  useEffect(() => {
    if (!enabled) return;
    let gesture: Gesture | null = null;
    // 指を離したあとの残りを動かしているばねと、それが動かすもの、着いた所で開いているか。動いていなければ null。
    let settling: { run: SpringRun; panel: HTMLElement; backdrop: HTMLElement | null; open: boolean } | null = null;
    // touched は、指を置いた要素である。ブラウザはタッチの続きをこの要素へ送り、描き直しでこの要素がページから
    // 外れたあとも送り続ける。外れた要素からは document まで上がってこないので、続きはここで待つ（遅いスマホが
    // 開いた画面を描いている途中にスワイプすると、ナビが途中まで出たまま止まっていた）。
    let touched: EventTarget | null = null;

    function follow(target: EventTarget | null) {
      unfollow();
      touched = target;
      touched?.addEventListener("touchmove", move as EventListener, { passive: false });
      touched?.addEventListener("touchend", end as EventListener);
      touched?.addEventListener("touchcancel", end as EventListener);
    }

    function unfollow() {
      touched?.removeEventListener("touchmove", move as EventListener);
      touched?.removeEventListener("touchend", end as EventListener);
      touched?.removeEventListener("touchcancel", end as EventListener);
      touched = null;
    }

    // tellOpen は、開閉を伝え、画面に出るまで待つ。待たずに板の位置をスタイルシートに返すと、伝える前の位置に1コマ戻る。
    function tellOpen(nextOpen: boolean) {
      if (nextOpen !== openRef.current) flushSync(() => onOpenChangeRef.current(nextOpen));
    }

    // settle は、指を離した板を、開いた所か閉じた所まで動かす。開閉は、着いてから伝える。伝えると画面全体を描き直すので、
    // 離した瞬間に伝えると、板がそこで止まってから跳ぶ。
    function settle({ panel, backdrop, offset, width }: Gesture, { open: nextOpen, speed }: { open: boolean; speed: number }) {
      let rested = false;
      const run = settlePanel({ panel, backdrop }, {
        open: nextOpen,
        offset,
        width,
        speed,
        onRest: () => {
          rested = true;
          settling = null;
          tellOpen(nextOpen);
          handBack(panel, backdrop);
        },
      });
      // 動きを減らす設定では、ばねは動かずにその場で着く。
      if (!rested) settling = { run, panel, backdrop, open: nextOpen };
    }

    function start(event: TouchEvent) {
      // A second finger while one drags the panel is not a new swipe; the first finger's lifting settles it.
      if (gesture?.dragging === true) return;
      // 板が着く前に触れたら、その指が押すものが今の開閉に合うように、先に伝える。
      if (settling !== null) tellOpen(settling.open);
      const panel = panelRef.current;
      const touch = event.touches[0];
      gesture = null;
      unfollow();
      if (panel === null || touch === undefined || event.touches.length > 1) return;
      if (dialogOpen(panel) || ownsTheTouch(event.target)) return;
      gesture = {
        panel,
        backdrop: backdropRef.current,
        opening: !openRef.current,
        startX: touch.clientX,
        startY: touch.clientY,
        startTime: event.timeStamp,
        dragging: false,
        base: openRef.current ? 0 : -panel.getBoundingClientRect().width,
        offset: openRef.current ? 0 : -panel.getBoundingClientRect().width,
        width: panel.getBoundingClientRect().width,
        tracker: newVelocityTracker(touch.clientX, touch.clientY, event.timeStamp),
      };
      follow(event.target);
    }

    function move(event: TouchEvent) {
      const touch = event.touches[0];
      if (gesture === null || touch === undefined) return;
      const across = touch.clientX - gesture.startX;
      const down = touch.clientY - gesture.startY;
      if (!gesture.dragging) {
        const direction = swipeDirection(across, down);
        if (direction === "undecided") return;
        const sideways = direction === "sideways";
        const towardsSettling = gesture.opening ? across > 0 : across < 0;
        const pressedLong = event.timeStamp - gesture.startTime >= longPressMillis;
        if (!sideways || !towardsSettling || pressedLong) {
          gesture = null;
          unfollow();
          return;
        }
        gesture.dragging = true;
        // A panel still on its way takes the finger where it is, rather than jumping back to where it started.
        if (settling !== null) {
          gesture.base = settling.run.stop();
          settling = null;
        }
      }
      // The page must not scroll under a finger that is moving the panel.
      event.preventDefault();
      gesture.offset = Math.min(0, Math.max(-gesture.width, gesture.base + across));
      placePanel(gesture.panel, gesture.offset);
      placeBackdrop(gesture.backdrop, gesture.offset, gesture.width);
      gesture.tracker.move(touch.clientX, touch.clientY, event.timeStamp);
    }

    function end(event: TouchEvent) {
      const finished = gesture;
      gesture = null;
      unfollow();
      if (finished === null || !finished.dragging) return;
      const travelled = Math.abs(finished.offset - finished.base);
      const speed = finished.tracker.velocity(event.timeStamp).x;
      const settles = strokeCarriesOn(
        { travelled, speed: finished.opening ? speed : -speed },
        { distance: finished.width * settleShare, flickSpeed },
      );
      const nextOpen = finished.opening ? settles : !settles;
      settle(finished, { open: nextOpen, speed });
    }

    document.addEventListener("touchstart", start, { passive: true });
    return () => {
      document.removeEventListener("touchstart", start);
      unfollow();
      // Swiping stops being offered mid-drag or mid-spring (the screen turned wider): the panel is handed back to the
      // stylesheet where its open state puts it.
      if (settling !== null) {
        settling.run.stop();
        // 片付けの途中では flushSync を使えないので、伝えるだけにする。
        if (settling.open !== openRef.current) onOpenChangeRef.current(settling.open);
        handBack(settling.panel, settling.backdrop);
      }
      if (gesture?.dragging === true) handBack(gesture.panel, gesture.backdrop);
    };
  }, [enabled, panelRef, backdropRef]);
}
