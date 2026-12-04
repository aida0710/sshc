// 縁を動く光（EdgeGlow）の形と、それを縁に沿って並べる小さな粒にする式。

// 光は1つで、縁の1周を 100 として数える。中心ほど濃く、前後へなだらかに薄くなる。いちばん長い所で縁の半分強を
// 占め、中心の濃い所はいちばん短い長さぶん続く。
export const longestLight = 56;
export const shortestLight = 6;
// 光の中心での、地の透け具合。0 に近いほど中心が濃い。
export const centerTransparency = 0.06;
// 細い線の太さと、にじみの元になる線の太さ（px）。
export const lineWidth = 1.2;
export const bloomWidth = 3;

// 線の粒の間隔（px）。粒はまっすぐなので、角丸の上では縁から少し浮く。半径 14px の角でも、粒の濃い所の浮きが
// 0.3px に収まる長さにする。粒の長さはこの2倍で、隣の粒と半分ずつ重なる。
const lineSpacing = 5;
// 線の粒の高さ（px）。真ん中の 1px が親の枠線の画素に重なる。太さ 1.2px の線は上下の画素へ 0.1px ずつはみ出す
// ので、上下の 1px には、そのぶんの薄い色を置く。粒の縁を画素の境目にそろえると、倍率が 1 の画面でも線がにじまない。
const lineSpriteHeight = 3;
const lineOverhangOpacity = (lineWidth - 1) / 2;
// にじみの粒の広がり（ガウスの標準偏差、px）と、いちばん濃い所の濃さ。1周だけの光のにじみ（太さ 3px の線を
// 3px ぼかして 45% に薄めたもの、index.css の .sshc-edge-glow-bloom）と同じに見える値である。
const bloomSpread = 3.12;
const bloomPeak = 0.172;
// にじみの粒の間隔（px）。広がりの2倍より狭くすると、粒の境目が見えない。
const bloomSpacing = 6;
// にじみの粒は、広がりの3倍の所で濃さが 0 になるようにする（そこでの元の濃さは中心の 1% ほど）。
const bloomReach = 3;

// LightSprite は、光を作る粒の1つである。粒は中心を縁の上に置き、縁に沿って動かす。
export type LightSprite = {
  // 光の中心から、進む向きへ測った縁の上の距離（px）。後ろの粒は負。
  distance: number;
  width: number;
  height: number;
  // 粒の塗り。色は文字の色（currentColor）から作るので、置く側が color で決める。
  background: string;
};

// lightDepth は、光の中心から distance（縁の1周を 100 とした距離）の所の、光の厚みである。厚みは重ねると足し算に
// なる量で、濃さは 1 - exp(-厚み) になる。粒を重ねても境目に濃淡が出ないよう、濃さではなく厚みを粒に分ける。
function lightDepth(distance: number): number {
  const fromEdge = (longestLight / 2 - Math.abs(distance)) / ((longestLight - shortestLight) / 2);
  return -Math.log(centerTransparency) * Math.max(0, Math.min(1, fromEdge));
}

function opacityOf(depth: number): number {
  return 1 - Math.exp(-depth);
}

function tint(opacity: number): string {
  return `color-mix(in srgb, currentColor ${(opacity * 100).toFixed(2)}%, transparent)`;
}

// spriteDistances は、光の届く範囲（中心から前後へ reach）に、spacing おきに並べた粒の位置を返す。
function spriteDistances(reach: number, spacing: number): number[] {
  const count = Math.ceil(reach / spacing);
  return Array.from({ length: 2 * count + 1 }, (_, index) => (index - count) * spacing);
}

// lineSprites は、細い線を作る粒を返す。粒の厚みは、真ん中からその両端へまっすぐ減る。隣の粒と重ねると、厚みは
// 粒の中心どうしをまっすぐ結んだ値になる。
function lineSprites(perimeter: number): LightSprite[] {
  const fadeSteps = 4;
  return spriteDistances((longestLight / 200) * perimeter, lineSpacing).flatMap((distance) => {
    const depth = lightDepth((distance / perimeter) * 100);
    if (depth === 0) return [];
    // along は、粒の長さの向きの濃淡を、濃さを strength 倍にして返す。
    const along = (strength: number) => {
      const stops = Array.from({ length: 2 * fadeSteps + 1 }, (_, index) => {
        const fromCenter = Math.abs(index - fadeSteps) / fadeSteps;
        return `${tint(strength * opacityOf(depth * (1 - fromCenter)))} ${((index / (2 * fadeSteps)) * 100).toFixed(1)}%`;
      });
      return `linear-gradient(90deg, ${stops.join(", ")})`;
    };
    const background = `${along(1)} 0 1px / 100% 1px no-repeat, ${along(lineOverhangOpacity)}`;
    return [{ distance, width: 2 * lineSpacing, height: lineSpriteHeight, background }];
  });
}

// bloomSprites は、にじみを作る丸い粒を返す。濃さが低いので、重ねた濃さはほぼ足し算になる。並べた粒の濃さの和が
// 光の濃さに比例するよう、1粒の濃さを、重なる粒の数で割る。
function bloomSprites(perimeter: number): LightSprite[] {
  const size = 2 * bloomReach * bloomSpread;
  const overlapping = (bloomSpread * Math.sqrt(2 * Math.PI)) / bloomSpacing;
  const fadeSteps = 6;
  return spriteDistances((longestLight / 200) * perimeter + bloomReach * bloomSpread, bloomSpacing).flatMap((distance) => {
    const peak = (bloomPeak * opacityOf(lightDepth((distance / perimeter) * 100))) / overlapping;
    if (peak === 0) return [];
    const atReach = Math.exp(-(bloomReach * bloomReach) / 2);
    const stops = Array.from({ length: fadeSteps + 1 }, (_, index) => {
      const spreads = (index / fadeSteps) * bloomReach;
      return `${tint(peak * (Math.exp(-(spreads * spreads) / 2) - atReach))} ${((index / fadeSteps) * 100).toFixed(1)}%`;
    });
    return [{ distance, width: size, height: size, background: `radial-gradient(closest-side, ${stops.join(", ")})` }];
  });
}

// lightSprites は、長さ perimeter（px）の縁を動く光を作る粒を返す。粒の数は縁の長さに比例する（1周 190px の
// 「作業中」の表示で 40 個ほど）。大きな部品には使わない。
export function lightSprites(perimeter: number): LightSprite[] {
  if (perimeter <= 0) return [];
  return [...lineSprites(perimeter), ...bloomSprites(perimeter)];
}
