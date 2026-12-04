// 角丸の四角の縁を1周する動きを、transform のキーフレームにする式。transform だけの動きは合成で進むので、
// 動いているあいだ、メインスレッドで描き直さない。

// EdgeBox は、縁をなぞる箱の大きさと角丸（px）である。
type EdgeBox = { width: number; height: number; radius: number };

// cornerRadius は、箱に収まる角丸である。高さの半分より大きい角丸は、端が半円のピルの形になる。
function cornerRadius({ width, height, radius }: EdgeBox): number {
  return Math.max(0, Math.min(radius, width / 2, height / 2));
}

// edgePerimeter は、縁の1周の長さ（px）である。
export function edgePerimeter(box: EdgeBox): number {
  const radius = cornerRadius(box);
  return 2 * (box.width - 2 * radius) + 2 * (box.height - 2 * radius) + 2 * Math.PI * radius;
}

// edgePathKeyframes は、縁の上を等速で1周する動きのキーフレームを返す。始まりは上の辺の左端で、時計回りに進む
// （SVG の rect の縁と同じ）。動かす要素は、中心を箱の左上の角に置いておく。要素は、縁の向きに沿って回る。
// 大きさの無い箱では、空を返す。
//
// どのキーフレームも「角の中心へ移す、回す、角丸のぶん外へ出す」の同じ並びで書く。辺では移す先だけ、角では回す
// 角度だけが変わるので、あいだを直線で補うと、辺はまっすぐ、角は円弧になる。区切りの時刻は辺と角の長さに比例する。
export function edgePathKeyframes(box: EdgeBox): Keyframe[] {
  const perimeter = edgePerimeter(box);
  if (perimeter === 0) return [];
  const radius = cornerRadius(box);
  const quarterArc = (Math.PI * radius) / 2;
  const right = box.width - radius;
  const bottom = box.height - radius;
  // 進む順に、辺の長さと、その辺の終わりにある角丸の中心。
  const legs = [
    { length: box.width - 2 * radius, corner: { x: right, y: radius } },
    { length: box.height - 2 * radius, corner: { x: right, y: bottom } },
    { length: box.width - 2 * radius, corner: { x: radius, y: bottom } },
    { length: box.height - 2 * radius, corner: { x: radius, y: radius } },
  ];
  const at = (center: { x: number; y: number }, turn: number) => `translate(${center.x}px, ${center.y}px) rotate(${turn}deg) translate(0px, ${-radius}px)`;

  const keyframes: Keyframe[] = [{ offset: 0, transform: at({ x: radius, y: radius }, 0) }];
  let travelled = 0;
  legs.forEach((leg, index) => {
    travelled += leg.length;
    keyframes.push({ offset: Math.min(1, travelled / perimeter), transform: at(leg.corner, index * 90) });
    travelled += quarterArc;
    // 足し算の端数で 1 をわずかに外れると、終わりのキーフレームとして扱われないので、終わりは 1 と書く。
    keyframes.push({ offset: index === legs.length - 1 ? 1 : travelled / perimeter, transform: at(leg.corner, (index + 1) * 90) });
  });
  return keyframes;
}
