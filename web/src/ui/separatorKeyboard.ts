import type { KeyboardEvent } from "react";

// Shift を押しながらの矢印は、1回でこの倍だけ動かす。端から端までを数回で渡れる大きさ。
const shiftMultiplier = 4;

type SeparatorRange = {
  value: number;
  minimum: number;
  maximum: number;
  // step は、矢印を1回押して動かす量。
  step: number;
  // shrinkKey と growKey は、値を小さくする矢印と大きくする矢印。どちらの側の大きさを値にするかで変わる。
  shrinkKey: "ArrowLeft" | "ArrowUp" | "ArrowDown";
  growKey: "ArrowRight" | "ArrowDown" | "ArrowUp";
  onResize: (value: number) => void;
};

// resizeFromKeyboard は、幅や高さを変える仕切り（role="separator"）のキー操作である。矢印で少しずつ、Shift と矢印で
// 大きく動かし、Home と End で端まで動かす。どの仕切りも同じキーで動くように、ここ1か所で決める。
export function resizeFromKeyboard(event: KeyboardEvent, { value, minimum, maximum, step, shrinkKey, growKey, onResize }: SeparatorRange): void {
  const distance = event.shiftKey ? step * shiftMultiplier : step;
  const destinations: Partial<Record<string, number>> = {
    [shrinkKey]: value - distance,
    [growKey]: value + distance,
    Home: minimum,
    End: maximum,
  };
  const destination = destinations[event.key];
  if (destination === undefined) return;
  event.preventDefault();
  onResize(Math.min(maximum, Math.max(minimum, destination)));
}
