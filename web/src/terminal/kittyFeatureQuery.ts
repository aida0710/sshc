import { kittyFormats, type KittyCommand } from "./kittyCommand";

type Supports = (value: string, command: KittyCommand) => boolean;

// 返事は打った入力としてプログラムへ戻るので、尋ねられた値は、仕様が許す整数の形だけを返す。
const integerForm = /^-?\d{1,10}$/;
const integer: Supports = (value) => integerForm.test(value);
const oneOf = (...values: (string | number)[]): Supports => (value) => values.map(String).includes(value);

const transmissionKeys: Record<string, Supports> = {
  f: oneOf(...Object.values(kittyFormats)),
  t: oneOf("d"),
  s: integer,
  v: integer,
  o: oneOf("z"),
};
const placementKeys: Record<string, Supports> = {
  x: integer,
  y: integer,
  w: integer,
  h: integer,
  X: integer,
  Y: integer,
  c: integer,
  r: integer,
  C: oneOf(0, 1),
  z: integer,
  U: oneOf(0, 1),
  // 画像ごとに配置を1つしか持てない addon の描き方では、配置の番号は意味を持たない。
  p: (value, command) => command.virtual && integer(value, command),
};
// キーは、プログラムが e= で尋ねる動作（a= の値）である。ここに無い動作（アニメーションの f・a・c）には対応していない。
const supportedKeys: Record<string, Record<string, Supports>> = {
  t: transmissionKeys,
  T: { ...transmissionKeys, ...placementKeys },
  p: placementKeys,
  q: transmissionKeys,
  d: { d: oneOf("a", "A", "i", "I"), p: integer },
};
// 返事に入れないと仕様が決めているキー。
const unreportedKeys = new Set(["a", "i", "I", "m", "q", "e"]);

// kittyFeatureReply は、対応している機能の問い合わせ（a=q に e= を付けたもの）への返事である。尋ねられたキーのうち、
// 対応しているものだけを並べる。動作に対応していなければ、e も入れない。
// https://sw.kovidgoyal.net/kitty/graphics-protocol/#querying-support-for-protocol-features
export function kittyFeatureReply(command: KittyCommand): string {
  const action = command.values.get("e") ?? "";
  const keys = Object.hasOwn(supportedKeys, action) ? supportedKeys[action] : undefined;
  const supported = keys === undefined ? [] : [
    `e=${action}`,
    ...[...command.values]
      .filter(([key, value]) => !unreportedKeys.has(key) && Object.hasOwn(keys, key) && keys[key]!(value, command))
      .map(([key, value]) => `${key}=${value}`),
  ];
  return `\u001b_G${[`i=${command.id}`, ...supported].join(",")};OK\u001b\\`;
}
