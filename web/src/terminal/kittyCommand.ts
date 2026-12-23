// kittyCommand は、kitty の画像の命令（APC G）の制御データを読む。値の読み方と省略時の値は @xterm/addon-image に
// 合わせ、検査する側（kittyImageGuard.ts）と描く側が同じ命令を同じように読むようにする。
// https://sw.kovidgoyal.net/kitty/graphics-protocol/

export const kittyFormats = { rgb: 24, rgba: 32, png: 100 } as const;

export type KittyCommand = {
  // values は、制御データに書かれたキーと値をそのまま持つ。
  values: ReadonlyMap<string, string>;
  quiet: number;
  action: string;
  format: number;
  width: number;
  height: number;
  compressed: boolean;
  more: boolean;
  medium: string;
  id: number | undefined;
  imageNumber: number | undefined;
  placement: number | undefined;
  // columns と rows は、画像を収める枠のマスの数である。省くと画像の大きさから決まる。
  columns: number | undefined;
  rows: number | undefined;
  // virtual は、画像をその場に描かず、置き場所文字（U+10EEEE）の所に描く配置（U=1）を表す。
  virtual: boolean;
  deleteSelector: string;
};

export function parseKittyCommand(control: string): KittyCommand {
  const values = new Map<string, string>();
  for (const part of control.split(",")) {
    const separator = part.indexOf("=");
    if (separator >= 0) values.set(part.slice(0, separator), part.slice(separator + 1));
  }
  const numberAt = (key: string) => {
    const value = values.get(key);
    return value === undefined ? undefined : Number.parseInt(value, 10);
  };
  return {
    values,
    quiet: numberAt("q") ?? 0,
    action: values.get("a") ?? "t",
    format: numberAt("f") ?? kittyFormats.rgba,
    width: numberAt("s") ?? 0,
    height: numberAt("v") ?? 0,
    compressed: values.get("o") === "z",
    more: numberAt("m") === 1,
    medium: values.get("t") ?? "d",
    id: numberAt("i"),
    imageNumber: numberAt("I"),
    placement: numberAt("p"),
    columns: numberAt("c"),
    rows: numberAt("r"),
    virtual: numberAt("U") === 1,
    deleteSelector: values.get("d") ?? "a",
  };
}
