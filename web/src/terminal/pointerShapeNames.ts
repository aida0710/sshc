// pointerShapeNames は、OSC 22 でプログラムが選べるマウスポインターの形である。kitty の仕様
// （https://sw.kovidgoyal.net/kitty/pointer-shapes/）が必ず対応するよう定めた名前で、どれもそのまま CSS の cursor の値に
// なる。プログラムが送った文字は、この一覧にあるときだけ CSS に渡す。
const pointerShapeNames: ReadonlySet<string> = new Set([
  "alias", "cell", "copy", "crosshair", "default", "e-resize", "ew-resize", "grab", "grabbing", "help", "move", "n-resize",
  "ne-resize", "nesw-resize", "no-drop", "not-allowed", "ns-resize", "nw-resize", "nwse-resize", "pointer", "progress",
  "s-resize", "se-resize", "sw-resize", "text", "vertical-text", "w-resize", "wait", "zoom-in", "zoom-out",
]);

// xtermPointerNames は、xterm の OSC 22 が使う X11 の名前（X11/cursorfont.h）のうち、同じ意味の形があるものである。
const xtermPointerNames: ReadonlyMap<string, string> = new Map([
  ["left_ptr", "default"],
  ["xterm", "text"],
  ["hand1", "pointer"],
  ["hand2", "pointer"],
  ["watch", "wait"],
  ["question_arrow", "help"],
  ["fleur", "move"],
  ["sb_h_double_arrow", "ew-resize"],
  ["sb_v_double_arrow", "ns-resize"],
  ["top_side", "n-resize"],
  ["bottom_side", "s-resize"],
  ["left_side", "w-resize"],
  ["right_side", "e-resize"],
  ["top_left_corner", "nw-resize"],
  ["top_right_corner", "ne-resize"],
  ["bottom_left_corner", "sw-resize"],
  ["bottom_right_corner", "se-resize"],
]);

// pointerShapeOf は、プログラムが送った名前の形を CSS の cursor の値で返す。知らない名前には undefined を返す。
export function pointerShapeOf(name: string): string | undefined {
  return pointerShapeNames.has(name) ? name : xtermPointerNames.get(name);
}
