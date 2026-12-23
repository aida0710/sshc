import type { IDisposable, Terminal } from "@xterm/xterm";
import { kittyPlaceholder } from "./kittyPlaceholderText";

// xterm.js の内部のうち、ここが触るところ。文字を書く処理に割り込む口は xterm.js の API に無い。
type InternalInputHandler = {
  print(data: Uint32Array, start: number, end: number): void;
  _curAttrData: { fg: number; bg: number };
};
type InternalTerminal = { _core?: { _inputHandler?: InternalInputHandler } };

// xterm.js がマスの属性に使うビット（common/buffer/Constants.ts の FgFlags.INVISIBLE と BgFlags.HAS_EXTENDED）。
const invisibleFlag = 0x40000000;
const extendedFlag = 0x10000000;

function firstPlaceholder(data: Uint32Array, start: number, end: number): number {
  for (let index = start; index < end; index += 1) if (data[index] === kittyPlaceholder) return index;
  return end;
}

// 結合文字の範囲は、置き場所文字のすぐ後ろでだけ調べる。
const mark = /^\p{M}$/u;

function endOfPlaceholders(data: Uint32Array, start: number, end: number): number {
  let index = start;
  while (index < end && (data[index] === kittyPlaceholder || mark.test(String.fromCodePoint(data[index]!)))) index += 1;
  return index;
}

// hideKittyPlaceholders は、置き場所文字を「見えない」属性（SGR 8）で書く。書体に無い文字なので、そのままでは画像の
// 周りや、画像がまだ無い所に□が並ぶ。属性なら、DOM でも WebGL でも、マスの地の色を残して字だけが消える。画面を別に
// 描く所（edgeRow.ts、screenPreview.ts）も、この属性を見て空白にする。
//
// 下線の色は配置の番号を表すが、xterm.js は下線の無いマスの下線の色を捨てる。捨てずに持つ印も一緒に付ける。
export function hideKittyPlaceholders(view: Terminal): IDisposable {
  const inputHandler = (view as unknown as InternalTerminal)._core?._inputHandler;
  if (inputHandler === undefined) return { dispose: () => undefined };
  const print = inputHandler.print;
  const printHidden = (data: Uint32Array, start: number, end: number) => {
    const attributes = inputHandler._curAttrData;
    const { fg, bg } = attributes;
    attributes.fg = fg | invisibleFlag;
    attributes.bg = bg | extendedFlag;
    print.call(inputHandler, data, start, end);
    attributes.fg = fg;
    attributes.bg = bg;
  };
  inputHandler.print = (data, start, end) => {
    let from = start;
    while (from < end) {
      const placeholder = firstPlaceholder(data, from, end);
      if (placeholder > from) print.call(inputHandler, data, from, placeholder);
      from = endOfPlaceholders(data, placeholder, end);
      if (from > placeholder) printHidden(data, placeholder, from);
    }
  };
  return {
    dispose() {
      inputHandler.print = print;
    },
  };
}
