import type { CSSProperties } from "react";
import type { SplitArea } from "../splitView/geometry";
import { desktopHeaderHeight, paneBorder, paneInset, phoneTerminalInset, splitViewInset } from "./terminalFrame";

type Place = {
  // area は、ターミナルの画面が使う広さ。
  area: SplitArea;
  // pane は、分割表示の中のペインの置き場所（splitViewGeometry）。
  pane: CSSProperties;
  // phone は、スマホの組み方で描くか。
  phone: boolean;
};

function addBox(parent: HTMLElement, className: string, style: CSSProperties = {}): HTMLElement {
  const box = document.createElement("div");
  box.className = className;
  Object.assign(box.style, style);
  parent.append(box);
  return box;
}

// measureOpeningHost は、これから開くターミナルの箱（[data-terminal-host]）の大きさ（px）を、描く部品と同じ余白と線の
// 見えない箱を置いて測る。余白の rem と線の太さは、画面の拡大率で px の端数が変わるので、数で足し引きしない。
// スマホの高さは、中身で変わるキーバーと入力欄の高さを引いていない。
export function measureOpeningHost({ area, pane, phone }: Place): { width: number; height: number } {
  const frame = addBox(document.body, `flex flex-col ${phone ? "" : splitViewInset}`, {
    position: "fixed", visibility: "hidden", width: `${area.width}px`, height: `${area.height}px`,
  });
  const splitView = addBox(frame, "relative flex-1");
  const paneBox = addBox(splitView, `absolute flex flex-col ${phone ? "" : paneInset}`, pane);
  const board = addBox(paneBox, `flex min-h-0 flex-1 flex-col ${phone ? "" : paneBorder}`);
  if (!phone) addBox(board, `shrink-0 ${desktopHeaderHeight}`);
  const card = addBox(board, `relative min-h-0 flex-1 ${phone ? phoneTerminalInset : ""}`);
  const host = getComputedStyle(addBox(card, "absolute inset-0"));
  const size = { width: Number.parseFloat(host.width), height: Number.parseFloat(host.height) };
  frame.remove();
  return size;
}
