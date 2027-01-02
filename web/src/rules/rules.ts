import { groupSegments } from "./groupPath";
import {
  aliasPattern,
  groupSegmentPattern,
  hostnamePattern,
  keyFileNamePattern,
  maxAliasLength,
  maxGroupSegmentBytes,
  maxGroupSegments,
  maxHostnameLength,
  maxKeyFileNameBytes,
  maxSnippetNameBytes,
  maxWorkspaceNameCharacters,
  publicKeyExtension,
  reservedAliases,
  reservedNames,
  restOfLineKeywords,
} from "./generated";
import { maxKeyBarPresetNameLength } from "./keyBar.generated";
import { maxShortcutPresetNameLength } from "./shortcuts.generated";
import { hasBidirectionalControl } from "../ui/unicodeFormatCharacters";

// byteLength は、UTF-8 でのバイト数である。エンジン（Go）は、長さの上限の多くをバイト数で数える。
export function byteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

// プリセットとマシンの名前の文字数の上限。エンジン（application の MaxPresetNameLength と MaxMachineNameLength）と
// 同じにする。
export const maxPresetNameLength = 80;
export const maxMachineNameLength = 80;

// NameProblem は、名前（接続名、グループ、ワークスペース、プリセットなど）を使用できない理由である。
export type NameProblem = "empty" | "characters" | "bidirectionalControl" | "tooLong" | "reserved";

// KeyFileNameProblem は、鍵のファイル名が使用できない理由である。
export type KeyFileNameProblem = NameProblem | "publicKeyExtension";

// characterOrLengthProblem は、文字の種類を長さより先に見る。上限はバイトで数えるので、日本語の名前は
// 上限の字数に届かなくても上限を超える。長さを先に見ると、字数の足りている名前を長すぎると言ってしまう。
function characterOrLengthProblem(name: string, { pattern, maxBytes }: { pattern: RegExp; maxBytes: number }): NameProblem | null {
  if (name === "") return "empty";
  if (!pattern.test(name)) return "characters";
  return byteLength(name) > maxBytes ? "tooLong" : null;
}

// aliasProblem は、新しく付ける接続名（作成、複製、名前の変更）を見る。前からある接続先の名前には使わない。
// reservedAliases の名前の接続先は、手で書いた設定にあれば接続できる。
export function aliasProblem(alias: string): NameProblem | null {
  const problem = characterOrLengthProblem(alias, { pattern: aliasPattern, maxBytes: maxAliasLength });
  if (problem !== null) return problem;
  return reservedAliases.has(alias) ? "reserved" : null;
}

// groupSegmentProblem は、グループの名前の1段（「/」で区切った1つ）を見る。
export function groupSegmentProblem(segment: string): NameProblem | null {
  const problem = characterOrLengthProblem(segment, { pattern: groupSegmentPattern, maxBytes: maxGroupSegmentBytes });
  if (problem !== null) return problem;
  return isReservedName(segment) ? "reserved" : null;
}

// keyFileNameProblem は、鍵を作るときと名前を変えるときのファイル名を見る。
export function keyFileNameProblem(fileName: string): KeyFileNameProblem | null {
  const problem = characterOrLengthProblem(fileName, { pattern: keyFileNamePattern, maxBytes: maxKeyFileNameBytes });
  if (problem !== null) return problem;
  if (fileName.endsWith(publicKeyExtension)) return "publicKeyExtension";
  return isReservedName(fileName) ? "reserved" : null;
}

function isReservedName(name: string): boolean {
  return reservedNames.has(name.toLowerCase());
}

// emptyOrBidirectionalProblem は、文字の種類を限らない名前が、空か、双方向制御文字を含むかを見る。双方向制御文字は、
// ブラウザが描くときにまわりの文字の並ぶ順を入れ替えるので、別の名前に見える。
function emptyOrBidirectionalProblem(name: string): NameProblem | null {
  if (name === "") return "empty";
  return hasBidirectionalControl(name) ? "bidirectionalControl" : null;
}

// characterLimitedNameProblem は、上限を文字数で決めた名前を見る。長さはエンジンと同じくコードポイントで数える。
// value.length で数えると、絵文字を2文字と数えて、エンジンが受け付ける名前を断ってしまう。
function characterLimitedNameProblem(name: string, maxCharacters: number): NameProblem | null {
  return emptyOrBidirectionalProblem(name) ?? (Array.from(name).length > maxCharacters ? "tooLong" : null);
}

export function workspaceNameProblem(name: string): NameProblem | null {
  return characterLimitedNameProblem(name, maxWorkspaceNameCharacters);
}

export function presetNameProblem(name: string): NameProblem | null {
  return characterLimitedNameProblem(name, maxPresetNameLength);
}

export function shortcutPresetNameProblem(name: string): NameProblem | null {
  return characterLimitedNameProblem(name, maxShortcutPresetNameLength);
}

export function keyBarPresetNameProblem(name: string): NameProblem | null {
  return characterLimitedNameProblem(name, maxKeyBarPresetNameLength);
}

export function machineNameProblem(name: string): NameProblem | null {
  return characterLimitedNameProblem(name, maxMachineNameLength);
}

export function snippetNameProblem(name: string): NameProblem | null {
  return emptyOrBidirectionalProblem(name) ?? (byteLength(name) > maxSnippetNameBytes ? "tooLong" : null);
}

// paletteNameProblem は、ユーザーが作った配色の名前を見る。空の名前は、保存するときに決まった名前にするので断らない。
// 長さは、欄の maxLength が上限で止める。
export function paletteNameProblem(name: string): NameProblem | null {
  return hasBidirectionalControl(name) ? "bidirectionalControl" : null;
}

// credentialNameProblem は、共有の認証情報の名前を見る。長さは画面では見ず、エンジンが断る。
export function credentialNameProblem(name: string): NameProblem | null {
  return emptyOrBidirectionalProblem(name);
}

export function isValidGroupName(name: string): boolean {
  if (name === "") return false;
  const segments = groupSegments(name);
  if (segments.length > maxGroupSegments) return false;
  return segments.every((segment) => groupSegmentProblem(segment) === null);
}

export function isValidAlias(alias: string): boolean {
  return aliasProblem(alias) === null;
}

export function isValidHostName(value: string): boolean {
  if (value.length === 0 || byteLength(value) > maxHostnameLength) return false;
  return value.includes(":") ? isValidIPv6(value) : hostnamePattern.test(value);
}

function isValidIPv4(value: string): boolean {
  const parts = value.split(".");
  if (parts.length !== 4) return false;
  return parts.every((part) => {
    if (!/^\d{1,3}$/.test(part)) return false;
    if (part.length > 1 && part.startsWith("0")) return false;
    return Number(part) <= 255;
  });
}

function isValidIPv6(value: string): boolean {
  if (value.includes("%")) return false;
  let expanded = value;
  if (value.includes(".")) {
    const separator = value.lastIndexOf(":");
    if (separator < 0 || !isValidIPv4(value.slice(separator + 1))) return false;
    expanded = `${value.slice(0, separator)}:0:0`;
  }
  const compression = expanded.indexOf("::");
  if (compression !== expanded.lastIndexOf("::")) return false;
  const compressed = compression >= 0;
  const sides = compressed ? expanded.split("::") : [expanded];
  if (sides.some((side) => side !== "" && side.split(":").some((part) => !/^[0-9A-Fa-f]{1,4}$/.test(part)))) {
    return false;
  }
  const groups = sides.reduce((total, side) => total + (side === "" ? 0 : side.split(":").length), 0);
  return compressed ? groups < 8 : groups === 8;
}

// formatValues は、Go の config.RenderArgument と同じ表記で値を並べる。
// OpenSSH の argv_split が同じ値に読み戻す書き方で、書けない値（改行と NUL）が
// あれば null を返す。
export function formatValues(values: readonly string[]): string | null {
  if (values.some((value) => /[\n\r\0]/.test(value))) return null;
  return values.map((value) => (needsQuoting(value) ? quoteValue(value) : value)).join(" ");
}

function needsQuoting(value: string): boolean {
  return (
    value === "" ||
    /[ \t"']/.test(value) ||
    value.startsWith("#") ||
    value.startsWith("=") ||
    value.endsWith("\\") ||
    value.includes("\\\\")
  );
}

// quoteValue は二重引用符で囲む。引用の中で argv_split がエスケープと読む形になる
// バックスラッシュと、末尾のバックスラッシュだけを二重にする。
function quoteValue(value: string): string {
  let quoted = '"';
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index]!;
    const next = value[index + 1];
    if (character === '"') {
      quoted += '\\"';
    } else if (character === "\\" && (next === undefined || next === "\\" || next === '"' || next === "'")) {
      quoted += "\\\\";
    } else {
      quoted += character;
    }
  }
  return `${quoted}"`;
}

// formatDirectiveValues は、keyword の行の値を画面で編集する文字列にする。
//
// ProxyCommand などの行の残りを値にするキーワードは、サーバーが書かれたとおりの
// 行の残りをひとつの値で渡す。値を読むのはシェルなので、引用し直さずにそのまま見せる。
export function formatDirectiveValues(keyword: string, values: readonly string[]): string | null {
  if (restOfLineKeywords.has(keyword.toLowerCase())) return values.join(" ");
  return formatValues(values);
}

// parseDirectiveValues は、画面で編集した文字列を keyword の行の値に戻す。
//
// 行の残りを値にするキーワードは、引数に分けずにひとつの値で送る。サーバーはそれを
// 引用せずに書く。閉じない引用は、OpenSSH が「invalid quotes」として設定ごと断るので
// ここで断る（unbalanced_quote）。サーバーと同じく、行末のコメントの中の引用符は数えない。
export function parseDirectiveValues(keyword: string, text: string): string[] {
  if (!restOfLineKeywords.has(keyword.toLowerCase())) return parseValues(text);
  const restOfLine = text.replace(/^[ \t]+|[ \t]+$/g, "");
  if (restOfLine === "") return [];
  splitWords(restOfLine, { commentEndsTheLine: true });
  return [restOfLine];
}

// parseValues は、Go の config パッケージと同じく OpenSSH の argv_split の規則で
// 値を分ける。引用は一重・二重とも語のどこでも開閉し、バックスラッシュは \" \' \\ と
// 引用の外の "\ " だけをエスケープとして読む。閉じない引用は unbalanced_quote。
export function parseValues(text: string): string[] {
  return splitWords(text, { commentEndsTheLine: false });
}

// splitWords は、argv_split の規則で text を語に分ける。commentEndsTheLine なら、
// Go の config.splitArguments と同じく、語の先頭の '#' から後ろをコメントとして読まない。
function splitWords(text: string, { commentEndsTheLine }: { commentEndsTheLine: boolean }): string[] {
  const values: string[] = [];
  let index = 0;
  while (index < text.length) {
    while (index < text.length && isSpace(text[index]!)) index += 1;
    if (index >= text.length) break;
    if (commentEndsTheLine && text[index] === "#") break;

    let value = "";
    let quote = "";
    while (index < text.length) {
      const character = text[index]!;
      const next = text[index + 1];
      if (character === "\\" && next !== undefined && isEscaped(next, quote)) {
        value += next;
        index += 2;
        continue;
      }
      if (quote === "" && isSpace(character)) break;
      if (quote === "" && (character === '"' || character === "'")) {
        quote = character;
      } else if (quote !== "" && character === quote) {
        quote = "";
      } else {
        value += character;
      }
      index += 1;
    }
    if (quote !== "") throw new Error("unbalanced_quote");
    values.push(value);
  }
  return values;
}

function isSpace(character: string): boolean {
  return character === " " || character === "\t";
}

function isEscaped(next: string, quote: string): boolean {
  if (next === "'" || next === '"' || next === "\\") return true;
  return next === " " && quote === "";
}
