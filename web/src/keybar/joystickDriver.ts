import { joystickDirection, type JoystickDirection, type JoystickOffset } from "./joystickDirection";
import { repeatIntervalMilliseconds, type JoystickRepeat } from "./joystickRepeat";

// JoystickDriver は、1回の押し込みのあいだ、指の位置から矢印を送る。倒して送り始める距離を越えたら1回送り、
// 倒したままなら待ちのあとに繰り返す。軽くはじくと、越えてすぐ離すので1回だけになる。ただのタップは何も送らない。
export type JoystickDriver = {
  // move は、指が offset へ動いたことを伝え、今送っている矢印（倒していなければ null）を返す。
  move: (offset: JoystickOffset) => JoystickDirection | null;
  // release は、指を離した位置を伝えて止める。速いはじきは、move がほとんど届かないまま離れるので、離した
  // 位置でも向きを決める。
  release: (offset: JoystickOffset) => void;
  // cancel は、何も送らずに止める（指を OS に取られた、キーバーが消えた）。
  cancel: () => void;
};

export function createJoystickDriver({ send, repeat, onDirection }: {
  send: (direction: JoystickDirection) => void;
  // repeat は、繰り返すたびに読む。押しているあいだに設定が変わっても、次の矢印から効く。
  repeat: () => JoystickRepeat;
  // onDirection は、送る矢印が変わったとき（倒した、向きを変えた、戻した）に呼ぶ。
  onDirection: (direction: JoystickDirection | null) => void;
}): JoystickDriver {
  let current: JoystickDirection | null = null;
  let timer: number | undefined;

  function stopRepeating() {
    window.clearTimeout(timer);
    timer = undefined;
  }

  function repeatAfter(direction: JoystickDirection, milliseconds: number) {
    timer = window.setTimeout(() => {
      send(direction);
      repeatAfter(direction, repeatIntervalMilliseconds(direction, repeat()));
    }, milliseconds);
  }

  function move(offset: JoystickOffset) {
    const next = joystickDirection(offset, current);
    if (next === current) return current;
    stopRepeating();
    current = next;
    onDirection(next);
    if (next !== null) {
      send(next);
      repeatAfter(next, repeat().delayMilliseconds);
    }
    return current;
  }

  function stop() {
    stopRepeating();
    if (current === null) return;
    current = null;
    onDirection(null);
  }

  return {
    move,
    release: (offset) => {
      move(offset);
      stop();
    },
    cancel: stop,
  };
}
