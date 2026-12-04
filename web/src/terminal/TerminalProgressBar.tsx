import { useTranslate } from "../i18n/context";
import type { TerminalProgress } from "./osc9Progress";
import { programProgressName } from "./programProgress";

// 線の色。進んだ分と、その下の薄い地の線は、この文字の色から作る（index.css の .sshc-progress-line）。
const lineColors = {
  indeterminate: "text-accent",
  normal: "text-accent",
  error: "text-danger",
  paused: "text-notice-ink",
} as const;

// TerminalProgressBar は、ペインのヘッダーの下の、進み具合の線である。何を出すかは headerProgress が決める。
// セッションの行は、同じ進み具合を、点の代わりの輪と印で出す（SessionMarker）。
export function TerminalProgressBar({ progress }: { progress: TerminalProgress }) {
  const t = useTranslate();
  if (progress.state === "none") return null;
  const indeterminate = progress.state === "indeterminate";
  return (
    <div
      role="progressbar"
      aria-label={programProgressName(t, progress)}
      aria-valuemin={0}
      aria-valuemax={100}
      {...(indeterminate ? {} : { "aria-valuenow": progress.percent })}
      className={`sshc-progress-line pointer-events-none absolute inset-x-0 bottom-0 ${lineColors[progress.state]}`}
    >
      {/* どこまでか分からないあいだは尾を引く光が流れ、分かるあいだは進んだ分の線が光る。 */}
      {indeterminate ? <div data-progress="indeterminate" /> : <div data-progress="amount" style={{ width: `${progress.percent}%` }} />}
    </div>
  );
}
