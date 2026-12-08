import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { playHaptic } from "../android/haptics";
import { createJoystickDriver, type JoystickDriver } from "../keybar/joystickDriver";
import type { JoystickDirection, JoystickOffset } from "../keybar/joystickDirection";
import { knobPosition, knobTranslate, parseKnobTranslate } from "../keybar/joystickKnob";
import type { JoystickRepeat } from "../keybar/joystickRepeat";
import { keepKeyboardAsIs } from "../ui/softKeyboard";

// DialPlace は、押しているあいだ出すダイヤルの置き場所である。押したキーの上に、画面の座標で置く。
export type DialPlace = { keyCenterX: number; keyTop: number };

type Gesture = { pointerId: number; originX: number; originY: number; offset: JoystickOffset; driver: JoystickDriver };

// useJoystickGesture は、キーバーのジョイスティックを押して倒す1本の指を追う。押しているあいだは、ダイヤルの
// つまみを指と同じだけ動かし（移動のたびに描き直さないよう、style へ直接書く）、離すと真ん中へ戻す。戻る途中で
// つかむと、つまみの今いる所から続けて動かせる。
export function useJoystickGesture({ repeat, onArrow, onRelease }: {
  repeat: JoystickRepeat;
  onArrow: (direction: JoystickDirection) => void;
  onRelease: () => void;
}) {
  const [dial, setDial] = useState<DialPlace | null>(null);
  const [direction, setDirection] = useState<JoystickDirection | null>(null);
  const knob = useRef<HTMLSpanElement>(null);
  const gesture = useRef<Gesture | null>(null);
  // 押しているあいだに変わった設定と、描き直しで変わった関数も、次の矢印から使う。
  const latest = useRef({ repeat, onArrow, onRelease });
  latest.current = { repeat, onArrow, onRelease };

  useEffect(() => () => gesture.current?.driver.cancel(), []);

  function placeKnob(offset: JoystickOffset, dragging: boolean) {
    const element = knob.current;
    if (element === null) return;
    if (dragging) element.dataset.dragging = "";
    else delete element.dataset.dragging;
    element.style.translate = knobTranslate(dragging ? knobPosition(offset) : { x: 0, y: 0 });
  }

  function end(finish: (driver: JoystickDriver, offset: JoystickOffset) => void) {
    const current = gesture.current;
    if (current === null) return;
    gesture.current = null;
    finish(current.driver, current.offset);
    placeKnob({ x: 0, y: 0 }, false);
    setDial(null);
    latest.current.onRelease();
  }

  function onPointerDown(event: ReactPointerEvent<HTMLElement>) {
    keepKeyboardAsIs(event);
    if (gesture.current !== null) return;
    // 指を OS やほかの部品（キーの段の横のスクロール）に取られないよう、離すまでこの要素が受け取る。
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const caught = knob.current === null ? { x: 0, y: 0 } : parseKnobTranslate(getComputedStyle(knob.current).translate);
    const driver = createJoystickDriver({
      send: (sent) => latest.current.onArrow(sent),
      repeat: () => latest.current.repeat,
      onDirection: (next) => {
        setDirection(next);
        if (next !== null) playHaptic("keyPress");
      },
    });
    gesture.current = { pointerId: event.pointerId, originX: event.clientX - caught.x, originY: event.clientY - caught.y, offset: caught, driver };
    const key = event.currentTarget.getBoundingClientRect();
    setDial({ keyCenterX: key.left + key.width / 2, keyTop: key.top });
    placeKnob(caught, true);
    driver.move(caught);
  }

  function onPointerMove(event: ReactPointerEvent<HTMLElement>) {
    const current = gesture.current;
    if (current === null || current.pointerId !== event.pointerId) return;
    current.offset = { x: event.clientX - current.originX, y: event.clientY - current.originY };
    placeKnob(current.offset, true);
    current.driver.move(current.offset);
  }

  function onPointerUp(event: ReactPointerEvent<HTMLElement>) {
    const current = gesture.current;
    if (current === null || current.pointerId !== event.pointerId) return;
    current.offset = { x: event.clientX - current.originX, y: event.clientY - current.originY };
    end((driver, offset) => driver.release(offset));
  }

  function onPointerCancel(event: ReactPointerEvent<HTMLElement>) {
    if (gesture.current?.pointerId !== event.pointerId) return;
    end((driver) => driver.cancel());
  }

  return {
    dial,
    direction,
    knob,
    handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onLostPointerCapture: onPointerCancel },
  };
}
