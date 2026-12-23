import type { IDisposable, Terminal } from "@xterm/xterm";
import { pointerShapeOf } from "./pointerShapeNames";

const pointerShapeOSC = 22;

// maxStackedShapes は、画面ごとに積める形の数である。kitty の仕様は 16 以上と定める。あふれたら一番下を捨てる。
const maxStackedShapes = 16;

// プログラムが形を選んでいないときの形。どちらも xterm.js のスタイルシートの値で、後者はプログラムがマウスの報告を
// 受けているときのものである。
const unsetShape = "text";
const grabbedShape = "default";

type PointerShapeOptions = {
  // replaying は、流し直している履歴かどうか。履歴の中の問い合わせには、とうに答えてある。
  replaying(): boolean;
  reply(sequence: string): void;
};

// attachPointerShape は、プログラムが OSC 22 で選んだマウスポインターの形を、ターミナルの上のポインターに使う。
// 形は通常の画面と代替画面で別に積む。全画面のプログラムを抜けると、シェルの側の形に戻る。リンクの上では、リンクを押せる
// ことが分かるよう、xterm.js のポインターのままにする。
export function attachPointerShape(view: Terminal, { replaying, reply }: PointerShapeOptions): IDisposable {
  const stacks: Record<"normal" | "alternate", string[]> = { normal: [], alternate: [] };
  const stack = () => stacks[view.buffer.active.type];
  const show = () => {
    if (view.element !== undefined) view.element.style.cursor = stack().at(-1) ?? "";
  };
  const reset = () => {
    stacks.normal = [];
    stacks.alternate = [];
    show();
  };
  const push = (names: readonly string[]) => {
    const shapes = names.map(pointerShapeOf).filter((shape) => shape !== undefined);
    stacks[view.buffer.active.type] = [...stack(), ...shapes].slice(-maxStackedShapes);
  };
  const set = (name: string) => {
    const shape = pointerShapeOf(name);
    // 空の名前は、選んだ形をやめて元の形に戻すこと。知らない名前は、今の形を変えない。
    if (name !== "" && shape === undefined) return;
    stack().pop();
    if (shape !== undefined) stack().push(shape);
  };
  const answer = (name: string): string => {
    if (name === "__current__") return stack().at(-1) ?? "0";
    if (name === "__default__") return unsetShape;
    if (name === "__grabbed__") return grabbedShape;
    return pointerShapeOf(name) === undefined ? "0" : "1";
  };

  const registrations = [
    view.parser.registerOscHandler(pointerShapeOSC, (data) => {
      const operation = /^[=<>?]/.exec(data)?.[0] ?? "=";
      const names = data.replace(/^[=<>?]/, "").split(",");
      if (operation === "?") {
        if (!replaying()) reply(`\u001b]${pointerShapeOSC};${names.map(answer).join(",")}\u001b\\`);
        return true;
      }
      if (operation === ">") push(names);
      else if (operation === "<") stack().pop();
      else set(names[0]!);
      show();
      return true;
    }),
    view.buffer.onBufferChange(show),
    // DECSTR と RIS。終わったプログラムのあとにエンジンが足す列（internal/terminal/leftover_modes.go）は DECSTR で
    // 終わるので、形を戻さずに終わったプログラムの形も残らない。
    view.parser.registerCsiHandler({ intermediates: "!", final: "p" }, () => {
      reset();
      return false;
    }),
    view.parser.registerEscHandler({ final: "c" }, () => {
      reset();
      return false;
    }),
  ];
  return {
    dispose() {
      for (const registration of registrations) registration.dispose();
    },
  };
}
