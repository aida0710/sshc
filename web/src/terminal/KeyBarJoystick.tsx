import type { RefObject } from "react";
import { createPortal } from "react-dom";
import { useTranslate } from "../i18n/context";
import type { JoystickDirection } from "../keybar/joystickDirection";
import { joystickRepeatOf } from "../keybar/joystickRepeat";
import { KeyFace } from "../keybar/KeyFace";
import { useScreenInterface } from "../settings/presetInterface";
import { Icon, type IconName } from "../ui/icons";
import { Presence } from "../ui/Presence";
import { keepKeyboardAsIs } from "../ui/softKeyboard";
import { useJoystickGesture, type DialPlace } from "./useJoystickGesture";

// ダイヤルの大きさ（px）と、押したキーの上の端とのあいだ。ダイヤルは指に隠れないよう、キーの上に出す。
const dialSize = 96;
const dialGap = 12;
// ダイヤルを画面の左右の端から離す幅。端のキーを押しても、ダイヤルが画面の外へ切れない。
const dialEdgeMargin = 8;

const dialArrows: { direction: JoystickDirection; icon: IconName; place: string }[] = [
  { direction: "ArrowUp", icon: "arrowUp", place: "left-1/2 top-1.5 -translate-x-1/2" },
  { direction: "ArrowDown", icon: "arrowDown", place: "bottom-1.5 left-1/2 -translate-x-1/2" },
  { direction: "ArrowLeft", icon: "arrowLeft", place: "left-1.5 top-1/2 -translate-y-1/2" },
  { direction: "ArrowRight", icon: "arrowRight", place: "right-1.5 top-1/2 -translate-y-1/2" },
];

// KeyBarJoystick は、キーバーの矢印4つを1つにまとめたキーである。押したまま倒すとその向きの矢印を送り、倒し
// 続けると繰り返す。押しているあいだは、キーの上にダイヤルを出し、つまみと送っている矢印を見せる。
export function KeyBarJoystick({ keyClassName, onArrow, onRelease }: {
  keyClassName: string;
  onArrow: (direction: JoystickDirection) => void;
  onRelease: () => void;
}) {
  const t = useTranslate();
  const repeat = joystickRepeatOf(useScreenInterface());
  const { dial, direction, knob, handlers } = useJoystickGesture({ repeat, onArrow, onRelease });
  return (
    <>
      <button
        type="button"
        data-touch-compact
        data-owns-touch
        data-joystick-direction={direction ?? undefined}
        aria-label={t("keyBar.arrowJoystick")}
        data-held={dial === null ? undefined : ""}
        {...handlers}
        onMouseDown={keepKeyboardAsIs}
        onContextMenu={(event) => event.preventDefault()}
        className={`${keyClassName} touch-none`}
      >
        <KeyFace barKey={{ key: "ArrowJoystick" }} iconClassName="size-[15px]" />
      </button>
      {createPortal(
        <Presence>{dial === null ? null : <JoystickDial place={dial} direction={direction} knob={knob} />}</Presence>,
        document.body,
      )}
    </>
  );
}

function dialPosition(place: DialPlace): { left: number; top: number } {
  const widest = window.innerWidth - dialSize - dialEdgeMargin;
  return {
    left: Math.min(Math.max(place.keyCenterX - dialSize / 2, dialEdgeMargin), widest),
    top: place.keyTop - dialGap - dialSize,
  };
}

// JoystickDial は、押しているあいだだけ出る、つまみと4つの矢印の丸い板である。読み上げには出さない（キーの
// 名前と、ターミナルに届いた矢印で足りる）。
function JoystickDial({ place, direction, knob }: {
  place: DialPlace;
  direction: JoystickDirection | null;
  knob: RefObject<HTMLSpanElement | null>;
}) {
  return (
    <div aria-hidden="true" data-joystick-dial className="sshc-joystick-dial pointer-events-none fixed z-40 size-24 rounded-full border border-line bg-toolbar shadow-float"
      style={dialPosition(place)}>
      {dialArrows.map((arrow) => (
        <Icon key={arrow.direction} name={arrow.icon}
          className={`sshc-joystick-arrow absolute size-3.5 ${arrow.place} ${direction === arrow.direction ? "text-accent" : "text-ink-faint"}`} />
      ))}
      <span className="absolute inset-0 flex items-center justify-center">
        <span ref={knob} data-active={direction === null ? undefined : ""} className="sshc-joystick-knob size-9 rounded-full border border-control-line bg-card shadow-float" />
      </span>
    </div>
  );
}
