import type { IBufferCell, IDisposable, Terminal } from "@xterm/xterm";

// CurrentStyle は、次に書く文字に付く属性（xterm.js の AttributeData）のうち、ここで読むところである。セルと同じ読み方が
// できる。
type CurrentStyle = Pick<IBufferCell,
  | "isBold" | "isDim" | "isItalic" | "isUnderline" | "isBlink" | "isInverse" | "isInvisible" | "isStrikethrough" | "isOverline"
  | "isFgRGB" | "isFgPalette" | "getFgColor" | "isBgRGB" | "isBgPalette" | "getBgColor"> & {
  getUnderlineStyle(): number;
};

// xterm.js の内部のうち、ここが読むところ。次に書く文字の属性は、xterm.js の API に無い。
type InternalTerminal = { _core?: { _inputHandler?: { _curAttrData?: CurrentStyle } } };

const foreground = { ansi: 30, brightAnsi: 90, extended: 38 };
const background = { ansi: 40, brightAnsi: 100, extended: 48 };

function rgbParameter(selector: number, color: number): string {
  // 2 のあとの空欄は色空間の番号である（ITU-T T.416）。
  return `${selector}:2::${color >> 16 & 0xff}:${color >> 8 & 0xff}:${color & 0xff}`;
}

function paletteParameter({ ansi, brightAnsi, extended }: typeof foreground, index: number): string {
  if (index < 8) return `${ansi + index}`;
  return index < 16 ? `${brightAnsi + index - 8}` : `${extended}:5:${index}`;
}

function underlineParameter(style: number): string {
  // 1本の下線は、下線の種類を知らないプログラムにも読める形で返す。
  return style <= 1 ? "4" : `4:${style}`;
}

// sgrParameters は、その属性にするための SGR の引数を返す。0 から始めるので、そのまま送れば同じ属性になる。
function sgrParameters(style: CurrentStyle): string {
  const parameters = ["0"];
  if (style.isBold()) parameters.push("1");
  if (style.isDim()) parameters.push("2");
  if (style.isItalic()) parameters.push("3");
  if (style.isUnderline()) parameters.push(underlineParameter(style.getUnderlineStyle()));
  if (style.isBlink()) parameters.push("5");
  if (style.isInverse()) parameters.push("7");
  if (style.isInvisible()) parameters.push("8");
  if (style.isStrikethrough()) parameters.push("9");
  if (style.isOverline()) parameters.push("53");
  if (style.isFgRGB()) parameters.push(rgbParameter(foreground.extended, style.getFgColor()));
  if (style.isFgPalette()) parameters.push(paletteParameter(foreground, style.getFgColor()));
  if (style.isBgRGB()) parameters.push(rgbParameter(background.extended, style.getBgColor()));
  if (style.isBgPalette()) parameters.push(paletteParameter(background, style.getBgColor()));
  return parameters.join(";");
}

type CurrentStyleReportOptions = {
  replaying(): boolean;
  reply(sequence: string): void;
};

// attachCurrentStyleReport は、今の文字の属性の問い合わせ（DECRQSS の m）に答える。xterm.js はいつも「属性なし」と答える。
// COLORTERM の届かない SSH の接続先の neovim は、24ビット色を設定してから尋ね、同じ色が返るかで 24ビット色を使うかを決める。
export function attachCurrentStyleReport(view: Terminal, { replaying, reply }: CurrentStyleReportOptions): IDisposable {
  return view.parser.registerDcsHandler({ intermediates: "$", final: "q" }, (data) => {
    const style = (view as unknown as InternalTerminal)._core?._inputHandler?._curAttrData;
    // ほかの設定の問い合わせには xterm.js が答える。
    if (data !== "m" || style === undefined) return false;
    if (!replaying()) reply(`\u001bP1$r${sgrParameters(style)}m\u001b\\`);
    return true;
  });
}
