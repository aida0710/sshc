import type { MouseEvent } from "react";

// RowMenu は、一覧の行やタブのうち、メニューを開いている1つ（id）と、メニューを開く所である。point は右クリックか
// 長押しをした点で、メニューの左上をそこに置く。null は、行の［…］の横に開くこと。
export type RowMenu = { id: string; point: { x: number; y: number } | null };

// rowMenuOpenedAt は、行を右クリックか長押しして開くメニューである。［…］のある行（besideButton）は［…］の横に、
// マウスで操作する PC の画面の、［…］を出さない行は、押した点に開く。キーボード（Shift+F10 など）のときは、ブラウザが行の中の点を渡す。
export function rowMenuOpenedAt(event: MouseEvent, { id, besideButton }: { id: string; besideButton: boolean }): RowMenu {
  return { id, point: besideButton ? null : { x: event.clientX, y: event.clientY } };
}
