// 作業中の印（WorkingMark.tsx）の形。角丸を 50%（丸）から変えていき、1周で丸に戻る。
//
// 角丸を CSS で動かすと、印が出ているあいだずっとメインスレッドで描き直すことになる。図形を重ねて大きさを変えると
// 描き直さずに済むが、変わる途中の輪郭に凹凸が出る。そこで、変わっていく輪郭をコマとして横に並べた1つの図形にし、
// 1コマずつ送る（index.css の .sshc-working-mark-strip）。送るのは transform だけで済む。

// Pose は、形が落ち着く時点である。at は1周の中の時刻（0〜1）で、回転の区切り（index.css の sshc-working-mark-turn）と
// そろえる。corners は、左上と右下の角丸、右上と左下の角丸で、大きさに対する割合で表す。
type Pose = { at: number; corners: readonly [number, number] };

const poses: readonly Pose[] = [
  { at: 0, corners: [0.5, 0.5] }, // 丸
  { at: 0.22, corners: [0.3, 0.3] }, // 角の丸い四角
  { at: 0.5, corners: [0.5, 0.16] }, // 葉の形
  { at: 0.78, corners: [0.16, 0.5] }, // 向きを変えた葉の形
  { at: 1, corners: [0.5, 0.5] },
];

// 1周（3秒）のコマの数。1秒に30コマで、いちばん大きい印（20px）でも、輪郭は1コマに 0.2px しか動かない。
export const workingMarkFrameCount = 90;

// コマを置く間隔。印1つぶんずつ空けて、隣のコマが窓（index.css の .sshc-working-mark-window）から見えないようにする。
// 整数にすると、どのコマも印とちょうど重なる。
export const workingMarkFramePitch = 2;

export const workingMarkViewBox = `0 0 ${workingMarkFrameCount * workingMarkFramePitch} 1`;

export function workingMarkCorners(at: number): readonly [number, number] {
  const next = Math.max(1, poses.findIndex((pose) => pose.at >= at));
  const from = poses[next - 1]!;
  const to = poses[next]!;
  // 落ち着く所で止まり、あいだをなめらかに進む。
  const progress = (1 - Math.cos((Math.PI * (at - from.at)) / (to.at - from.at))) / 2;
  const between = (corner: 0 | 1) => from.corners[corner] + (to.corners[corner] - from.corners[corner]) * progress;
  return [between(0), between(1)];
}

function outline(frame: number): string {
  const [a, b] = workingMarkCorners(frame / workingMarkFrameCount);
  const left = frame * workingMarkFramePitch;
  const point = (x: number, y: number) => `${(left + x).toFixed(3)} ${y.toFixed(3)}`;
  const corner = (radius: number, x: number, y: number) => `A${radius.toFixed(3)} ${radius.toFixed(3)} 0 0 1 ${point(x, y)}`;
  return `M${point(a, 0)}L${point(1 - b, 0)}${corner(b, 1, b)}L${point(1, 1 - a)}${corner(a, 1 - a, 1)}L${point(b, 1)}${corner(b, 0, 1 - b)}L${point(0, a)}${corner(a, a, 0)}Z`;
}

export const workingMarkPath = Array.from({ length: workingMarkFrameCount }, (_, frame) => outline(frame)).join("");
