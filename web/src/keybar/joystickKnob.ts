import { rubberBand } from "../ui/rubberBand";
import type { JoystickOffset } from "./joystickDirection";

// ジョイスティックのつまみが、ダイヤルの真ん中から動ける距離（px）。ダイヤル（96px）の半径から、つまみ（36px）の
// 半径と縁の余白（6px）を引いた値。
const joystickKnobTravel = 24;

// knobPosition は、指が offset だけ動いたときのつまみの位置である。動ける距離までは指と同じだけ動き、その先は
// ゴムのように少しずつしか動かない。ぴたりと止めると、指がつまみから離れたように見える。
export function knobPosition(offset: JoystickOffset): JoystickOffset {
  const distance = Math.hypot(offset.x, offset.y);
  if (distance <= joystickKnobTravel) return offset;
  const shown = joystickKnobTravel + rubberBand(distance - joystickKnobTravel, joystickKnobTravel);
  return { x: (offset.x / distance) * shown, y: (offset.y / distance) * shown };
}

// knobTranslate は、つまみの CSS の translate の値である。
export function knobTranslate(position: JoystickOffset): string {
  return `${position.x}px ${position.y}px`;
}

// parseKnobTranslate は、戻る途中のつまみの、今の translate（getComputedStyle の値）を読む。戻る途中でつかんだ
// 指が、つまみの今いる所から続けて動かせるようにするため。読めない値（none、空）は真ん中とする。
export function parseKnobTranslate(value: string): JoystickOffset {
  const [x, y] = value.split(" ").map((part) => Number.parseFloat(part));
  return { x: Number.isFinite(x) ? x ?? 0 : 0, y: Number.isFinite(y) ? y ?? 0 : 0 };
}
