import type { CSSProperties } from "react";
import { monospaceTextEms } from "../ui/monospaceTextWidth";
import { keyLook } from "./keyBarCatalog";
import type { KeyBarKey } from "./keySequences";

// キーは、並びの列を1つ使う。カスタムキーの名前は8文字まで付けられ、1列に収まらないことがあるので、そのキーだけが
// 名前の収まる数の列を使う。

// KeyGrid は、キーの並びの、列のいちばん狭いときの幅（px）と、キーの字の大きさ（px）である。
export type KeyGrid = { minimumColumnWidth: number; fontSize: number };

// keyGap は、キーの左右の透明な線（keyBarStyles.ts の keyBarKeyGap）を合わせた幅（px）である。
const keyGap = 4;

function keyNameEms(key: KeyBarKey): number {
  const { face } = keyLook(key);
  return face.kind === "text" ? monospaceTextEms(face.text) : 0;
}

// keyColumns は、キー key が grid で使う列の数である。アイコンのキーと、用意した名前（長くて Ctrl や Home の4文字）の
// キーは1列に収まる。
export function keyColumns(key: KeyBarKey, grid: KeyGrid): number {
  return Math.max(Math.ceil((keyNameEms(key) * grid.fontSize + keyGap) / grid.minimumColumnWidth), 1);
}

// keyColumnStyle は、キーを keyColumns の列に広げ、OS の拡大で字をどこまで大きくできるかを index.css の
// .sshc-key-letters に伝える。
export function keyColumnStyle(key: KeyBarKey, grid: KeyGrid): CSSProperties {
  const nameEms = keyNameEms(key);
  if (nameEms === 0) return {};
  const columns = keyColumns(key, grid);
  return { gridColumn: `span ${columns}`, "--key-columns": columns, "--key-name-ems": nameEms } as CSSProperties;
}
