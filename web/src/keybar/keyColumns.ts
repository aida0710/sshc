import type { CSSProperties } from "react";
import { monospaceTextEms, wideCharacterCount } from "../ui/monospaceTextWidth";
import { keyLook } from "./keyBarCatalog";
import type { KeyBarKey } from "./keySequences";

// キーは、並びの列を1つ使う。カスタムキーの名前は8文字まで付けられ、1列に収まらないことがあるので、そのキーだけが
// 名前の収まる数の列を使う。

// KeyGrid は、キーの並びの、列のいちばん狭いときの幅（px）と、キーの字の大きさ（px）である。
export type KeyGrid = { minimumColumnWidth: number; fontSize: number };

// keyGap は、キーの左右の透明な線（keyBarStyles.ts の keyBarKeyGap）を合わせた幅（px）である。
const keyGap = 4;

// keyName は、キーに出す名前である。アイコンのキーでは空になる。
function keyName(key: KeyBarKey): string {
  const { face } = keyLook(key);
  return face.kind === "text" ? face.text : "";
}

// keyColumns は、キー key が grid で使う列の数である。アイコンのキーと、用意した名前（長くて Ctrl や Home の4文字）の
// キーは1列に収まる。
export function keyColumns(key: KeyBarKey, grid: KeyGrid): number {
  return Math.max(Math.ceil((monospaceTextEms(keyName(key)) * grid.fontSize + keyGap) / grid.minimumColumnWidth), 1);
}

// keyColumnStyle は、キーを keyColumns の列に広げ、OS の拡大で字をどこまで大きくできるかを index.css の
// .sshc-key-letters に伝える。
export function keyColumnStyle(key: KeyBarKey, grid: KeyGrid): CSSProperties {
  const name = keyName(key);
  if (name === "") return {};
  const columns = keyColumns(key, grid);
  return {
    gridColumn: `span ${columns}`,
    "--key-columns": columns,
    "--key-name-ems": monospaceTextEms(name),
    "--key-name-wide-characters": wideCharacterCount(name),
  } as CSSProperties;
}
