import { withoutBidirectionalControls } from "../ui/unicodeFormatCharacters";
import { hexColor, paletteColorKeys, type PaletteColorKey, type PaletteColors } from "./paletteColors";

// ほかのターミナルの配色のファイルを読み、ユーザーが作る配色の色にする。読める形は、Windows Terminal の配色の JSON
// （settings.json の schemes も）、iTerm2 の .itermcolors、Ghostty と kitty の配色のファイルである。

export type ImportedPalette = {
  // name は、ファイルに書いてある配色の名前か、ファイルの名前（拡張子を除く）。どちらも無ければ空。双方向制御文字の
  // ある名前は保存できないので、取り除いてある。残った名前は、取り込んだあとに名前の欄で直せる。
  name: string;
  colors: PaletteColors;
};

type Found = Partial<Record<PaletteColorKey, string>>;

const ansiKeys = paletteColorKeys.slice(4) as readonly PaletteColorKey[];

// importPalette は、fileName のファイルの中身 text を配色として読む。地・字・ANSI の 16 色のどれかが無ければ null。
export function importPalette({ fileName, text }: { fileName: string; text: string }): ImportedPalette | null {
  const trimmed = text.trim();
  const read = trimmed.startsWith("{") ? fromWindowsTerminal(trimmed) : trimmed.startsWith("<") ? fromItermColors(trimmed) : fromKeyValueLines(trimmed);
  if (read === null) return null;
  const colors = completed(read.found);
  if (colors === null) return null;
  return { name: importedName(read.name) || importedName(fileName.replace(/\.[^.]*$/, "")), colors };
}

function importedName(name: string): string {
  return withoutBidirectionalControls(name).trim();
}

// completed は、見つけた色を 20 色にそろえる。カーソルが無ければ字の色、選択範囲が無ければ明るい黒にする。
function completed(found: Found): PaletteColors | null {
  const required: readonly PaletteColorKey[] = ["background", "foreground", ...ansiKeys];
  if (required.some((key) => found[key] === undefined)) return null;
  return {
    ...(found as PaletteColors),
    cursor: found.cursor ?? found.foreground!,
    selection: found.selection ?? found.brightBlack!,
  };
}

// Windows Terminal は、紫を purple と書き、カーソルと選択範囲を cursorColor と selectionBackground と書く。
const windowsTerminalNames: Record<string, PaletteColorKey> = {
  background: "background", foreground: "foreground", cursorColor: "cursor", selectionBackground: "selection",
  black: "black", red: "red", green: "green", yellow: "yellow", blue: "blue", purple: "magenta", magenta: "magenta", cyan: "cyan", white: "white",
  brightBlack: "brightBlack", brightRed: "brightRed", brightGreen: "brightGreen", brightYellow: "brightYellow", brightBlue: "brightBlue",
  brightPurple: "brightMagenta", brightMagenta: "brightMagenta", brightCyan: "brightCyan", brightWhite: "brightWhite",
};

function fromWindowsTerminal(text: string): { name: string; found: Found } | null {
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return null; }
  if (typeof parsed !== "object" || parsed === null) return null;
  const record = parsed as Record<string, unknown>;
  // settings.json を渡されたときは、最初の配色を読む。
  const scheme = Array.isArray(record.schemes) ? record.schemes[0] : record;
  if (typeof scheme !== "object" || scheme === null) return null;
  const found: Found = {};
  for (const [field, value] of Object.entries(scheme as Record<string, unknown>)) {
    const key = windowsTerminalNames[field];
    const color = typeof value === "string" ? hexColor(value) : null;
    if (key !== undefined && color !== null) found[key] = color;
  }
  const name = (scheme as Record<string, unknown>).name;
  return { name: typeof name === "string" ? name : "", found };
}

const itermNames: Record<string, PaletteColorKey> = {
  "Background Color": "background", "Foreground Color": "foreground", "Cursor Color": "cursor", "Selection Color": "selection",
  ...Object.fromEntries(ansiKeys.map((key, index) => [`Ansi ${index} Color`, key])),
};

// fromItermColors は、iTerm2 の .itermcolors（plist の XML）を読む。色は、0〜1 の Red・Green・Blue Component で書く。
function fromItermColors(text: string): { name: string; found: Found } | null {
  const document = new DOMParser().parseFromString(text, "application/xml");
  const top = document.querySelector("plist > dict");
  if (top === null || document.querySelector("parsererror") !== null) return null;
  const found: Found = {};
  for (const [field, value] of dictEntries(top)) {
    const key = itermNames[field];
    if (key === undefined || value.tagName !== "dict") continue;
    const components = Object.fromEntries([...dictEntries(value)].map(([name, number]) => [name, Number.parseFloat(number.textContent ?? "")]));
    const [red, green, blue] = ["Red Component", "Green Component", "Blue Component"].map((name) => components[name]);
    if ([red, green, blue].some((part) => part === undefined || Number.isNaN(part))) continue;
    const color = hexColor(`rgb(${red! * 255} ${green! * 255} ${blue! * 255})`);
    if (color !== null) found[key] = color;
  }
  return { name: "", found };
}

// dictEntries は、plist の dict の、key とその次の値の組。
function* dictEntries(dict: Element): Generator<[string, Element]> {
  const children = [...dict.children];
  for (let index = 0; index + 1 < children.length; index += 2) {
    if (children[index]!.tagName === "key") yield [children[index]!.textContent?.trim() ?? "", children[index + 1]!];
  }
}

// Ghostty（「palette = 0=」に色、cursor-color = …）と kitty（「color0」に色、selection_background …）の名前。
const lineNames: Record<string, PaletteColorKey> = {
  "background": "background", "foreground": "foreground",
  "cursor-color": "cursor", "cursor": "cursor",
  "selection-background": "selection", "selection_background": "selection",
};

function fromKeyValueLines(text: string): { name: string; found: Found } | null {
  const found: Found = {};
  for (const line of text.split(/\r?\n/)) {
    const content = line.replace(/#(?![0-9a-fA-F]{3,8}\b).*$/, "").trim();
    const match = /^([\w-]+)\s*(?:=\s*|\s+)(.+)$/.exec(content);
    if (match === null) continue;
    const [, field, value] = match as unknown as [string, string, string];
    const indexed = field === "palette" ? /^(\d{1,2})\s*=\s*(\S+)$/.exec(value) : /^color(\d{1,2})$/.exec(field);
    const key = indexed === null ? lineNames[field] : ansiKeys[Number(indexed[1])];
    const colorText = (field === "palette" && indexed !== null ? indexed[2]! : value).trim();
    const color = hexColor(colorText.startsWith("#") ? colorText : `#${colorText}`);
    if (key !== undefined && color !== null) found[key] = color;
  }
  return Object.keys(found).length === 0 ? null : { name: "", found };
}
