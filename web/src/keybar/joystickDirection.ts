// キーバーのジョイスティックが、指の位置からどの矢印を送るかを決める。指は真っすぐ動かないので、決めた向きを
// 少しのぶれでは変えない（ヒステリシス）。斜めの近くで揺れても矢印が入れ替わらず、真ん中へ少し戻しても
// 繰り返しが止まらない。

export type JoystickDirection = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";

// JoystickOffset は、押した点からの指の動き（右と下が正、px）である。
export type JoystickOffset = { x: number; y: number };

// 矢印を送り始める距離。キーに置いただけの指も数 px は揺れるので、それより大きくし、キーの幅（39px）の
// 3分の1ほどにする。
export const joystickEngageDistance = 14;
// いったん倒したあと、矢印をやめる距離。送り始める距離より内側にして、真ん中へ少し戻しただけでは止めない。
export const joystickReleaseDistance = 8;
// 倒している軸からもう一方の軸へ移るには、もう一方の動きが今の軸の動きのこの倍を超える必要がある
// （約56度）。斜めの45度の前後で揺れても向きが変わらない。
const switchAxisRatio = 1.5;

function isVertical(direction: JoystickDirection): boolean {
  return direction === "ArrowUp" || direction === "ArrowDown";
}

function verticalDirection(y: number): JoystickDirection {
  return y < 0 ? "ArrowUp" : "ArrowDown";
}

function horizontalDirection(x: number): JoystickDirection {
  return x < 0 ? "ArrowLeft" : "ArrowRight";
}

// joystickDirection は、指が offset にあるときに送る矢印を返す。previous はその直前に送っていた矢印で、倒して
// いなければ null。動きが同じ大きさなら上下にする。スマホでよく使うのは、一覧や履歴を動かす上下だからである。
export function joystickDirection(offset: JoystickOffset, previous: JoystickDirection | null): JoystickDirection | null {
  const distance = Math.hypot(offset.x, offset.y);
  const across = Math.abs(offset.x);
  const along = Math.abs(offset.y);
  if (previous === null) {
    if (distance < joystickEngageDistance) return null;
    return across > along ? horizontalDirection(offset.x) : verticalDirection(offset.y);
  }
  if (distance < joystickReleaseDistance) return null;
  if (isVertical(previous)) {
    return across > along * switchAxisRatio ? horizontalDirection(offset.x) : verticalDirection(offset.y);
  }
  return along > across * switchAxisRatio ? verticalDirection(offset.y) : horizontalDirection(offset.x);
}
