import { selectionHeldIn } from "./selectionOverlay";

type TerminalSize = { cols: number; rows: number };

// スマホで、キーボードを出したまま文字を長押しすると、選んだところで入力欄からフォーカスが外れ、キーボードが
// 下がって画面が下へ伸びる。ここでターミナルを合わせ直すと、行が増え、全画面のプログラム（Claude Code など）は
// 画面を描き直す。選択の重ね絵は形が変わると選択を放すので、選んだ文字が消える。
//
// attachSelectionFitHold は fit を包み、重ね絵が文字を選んでいるあいだは、幅が同じで行が増えるだけの合わせ直しを、
// 選び終わるまで待たせる。今の行はどれも見えたままなので、待たせても隠れる行は無い。幅が変わる・行が減る
// 合わせ直し（向きを変えた、キーボードを出した）は、見えない所ができるので、すぐ行う。
export function attachSelectionFitHold(
  container: HTMLElement,
  { fit, current, proposed }: { fit: () => void; current: () => TerminalSize; proposed: () => TerminalSize | undefined },
): { fit: () => void; dispose: () => void } {
  let held = false;
  const fitUnlessSelecting = () => {
    const next = proposed();
    const now = current();
    if (selectionHeldIn(container) && next !== undefined && next.cols === now.cols && next.rows >= now.rows) {
      held = true;
      return;
    }
    held = false;
    fit();
  };
  const selectionChanged = () => {
    if (held && !selectionHeldIn(container)) fitUnlessSelecting();
  };
  container.ownerDocument.addEventListener("selectionchange", selectionChanged);
  return {
    fit: fitUnlessSelecting,
    dispose: () => container.ownerDocument.removeEventListener("selectionchange", selectionChanged),
  };
}
