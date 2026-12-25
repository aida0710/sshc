import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { resizeFromKeyboard } from "./separatorKeyboard";

export type SplitDirection = "horizontal" | "vertical";

const minimumSplitRatio = 10;
const maximumSplitRatio = 90;
// 矢印を1回押して動かす割合（%）。端から端まで16回で渡れる。
const keyboardStep = 5;
// evenSplitRatio gives both halves the same share; an unreadable ratio falls back to it.
export const evenSplitRatio = 50;

export function clampSplitRatio(ratio: number): number {
  return Number.isFinite(ratio) ? Math.min(maximumSplitRatio, Math.max(minimumSplitRatio, Math.round(ratio))) : evenSplitRatio;
}

// SplitMinimum is how many px each half needs at least, along the split.
export type SplitMinimum = { first: number; second: number };

// minimumShareRatio は、2つの半分に、それぞれの最小の大きさに比例して分ける比率である。
// 最小の大きさが同じペインの並びなら、どのペインも同じ大きさになる。整数に丸めない。3つ並びの 33.3% を
// 33% にすると、最小の大きさの合計ちょうどの広さで、1つのペインが最小を数px割るため。
export function minimumShareRatio(minimum: SplitMinimum): number {
  return Math.min(maximumSplitRatio, Math.max(minimumSplitRatio, minimum.first / (minimum.first + minimum.second) * 100));
}

// fitSplitRatio is clampSplitRatio that also leaves each half its minimum in
// px of extentPx. When both minimums do not fit, they share what there is.
export function fitSplitRatio(ratio: number, extentPx: number, minimum: SplitMinimum): number {
  const rounded = clampSplitRatio(ratio);
  if (extentPx <= 0) return rounded;
  const lowest = Math.max(minimumSplitRatio, Math.ceil(minimum.first / extentPx * 100));
  const highest = Math.min(maximumSplitRatio, Math.floor(100 - minimum.second / extentPx * 100));
  if (lowest > highest) return minimumShareRatio(minimum);
  return Math.min(highest, Math.max(lowest, rounded));
}

// SplitResizeHandle is the thin bar between the two halves of a split. It sits
// between them as a flex sibling and reports the first half's share of the
// parent as a percentage, so the parent can lay both halves out with flexBasis.
export function SplitResizeHandle({
  direction,
  ratio,
  label,
  onRatioChange,
  style,
  look = "line",
  minimum = { first: 0, second: 0 },
}: {
  direction: SplitDirection;
  ratio: number;
  label: string;
  style?: CSSProperties;
  // minimum keeps each half at least this many px, however far it is dragged.
  minimum?: SplitMinimum;
  // "line" draws the divider between two panes that touch; "gap" sits in the space between
  // two boards and shows only while the pointer is on it.
  look?: "line" | "gap";
  onRatioChange: (ratio: number) => void;
}) {
  const row = direction === "horizontal";

  function beginResize(event: ReactPointerEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    const container = event.currentTarget.parentElement;
    if (container === null) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const move = (next: PointerEvent) => {
      const bounds = container.getBoundingClientRect();
      const extent = row ? bounds.width : bounds.height;
      if (extent <= 0) return;
      const offset = row ? next.clientX - bounds.left : next.clientY - bounds.top;
      onRatioChange(fitSplitRatio(offset / extent * 100, extent, minimum));
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", stop);
      window.removeEventListener("pointercancel", stop);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", stop, { once: true });
    window.addEventListener("pointercancel", stop, { once: true });
  }

  function resizeWithKeyboard(event: ReactKeyboardEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.parentElement?.getBoundingClientRect();
    const extent = bounds === undefined ? 0 : row ? bounds.width : bounds.height;
    resizeFromKeyboard(event, {
      value: ratio,
      minimum: minimumSplitRatio,
      maximum: maximumSplitRatio,
      step: keyboardStep,
      shrinkKey: row ? "ArrowLeft" : "ArrowUp",
      growKey: row ? "ArrowRight" : "ArrowDown",
      onResize: (next) => onRatioChange(fitSplitRatio(next, extent, minimum)),
    });
  }

  return (
    <div
      style={style}
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation={row ? "vertical" : "horizontal"}
      aria-valuemin={minimumSplitRatio}
      aria-valuemax={maximumSplitRatio}
      aria-valuenow={ratio}
      onPointerDown={beginResize}
      onKeyDown={resizeWithKeyboard}
      className={`shrink-0 touch-none transition-colors hover:bg-accent focus:bg-accent focus:outline-none ${look === "line" ? "bg-line" : "bg-transparent"} ${row ? "w-1 cursor-col-resize" : "h-1 cursor-row-resize"}`}
    />
  );
}
