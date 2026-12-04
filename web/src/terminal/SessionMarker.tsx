import type { CSSProperties } from "react";
import type { TerminalSession } from "../api/terminalSessions";
import type { ProgramProgress } from "./programProgress";
import type { ShownProgramStatus } from "./programStatus";
import { useSharedTurn } from "../ui/useSharedTurn";
import { sessionMarkerClass } from "./sessionStatus";

// The connection dot takes the size of the program status marks, an 11px circle,
// so a row's name stays in place when a status takes the dot's place and the two
// look alike in the list. The circle is centred on the 18px name line. Where the
// letters sit in that line depends on the platform's font: measured, the circle is
// within 1px of their middle on Android and Windows, and only Linux at twice the
// pixel density draws the letters a pixel higher.
const markerCircle = "mt-[3.5px] size-[11px] shrink-0 rounded-full";

// The mark that stands for each program status that needs the person: a filled
// circle with a sign once it waits on them, failed or is done.
const programStatusMarks: Record<Exclude<ShownProgramStatus["state"], "working">, { fill: string; sign: string }> = {
  blocked: { fill: "bg-notice-ink shadow-[0_0_0_3px_color-mix(in_srgb,var(--ui-notice-ink)_22%,transparent)]", sign: "!" },
  error: { fill: "bg-danger", sign: "×" },
  done: { fill: "bg-live", sign: "✓" },
};

// The progress ring takes the colors of the bar under the pane header (TerminalProgressBar).
const progressRingColors: Record<Exclude<ProgramProgress["state"], "indeterminate">, string> = {
  normal: "text-accent",
  error: "text-danger",
  paused: "text-notice-ink",
};

// SessionMarker は、セッションの行の先頭の印である。中のプログラムが知らせることは、セッションがつながっているかを
// 示す点の代わりに出す。まず、ユーザーを待つプログラムの状態（OSC 7501）。次に、どこまで進んだか（OSC 9;4）を、
// その分だけ埋めた輪で。どこまでか分からないまま作業しているあいだは、回りながら形を変える印。読み上げには行の状態の
// 文が同じことを伝えるので、印は読み上げから隠す。
export function SessionMarker({ session, unread, programStatus, programProgress }: {
  session: TerminalSession;
  unread: boolean;
  programStatus: ShownProgramStatus | null;
  programProgress: ProgramProgress | null;
}) {
  if (programStatus !== null && programStatus.state !== "working") {
    const mark = programStatusMarks[programStatus.state];
    return (
      <span aria-hidden="true" data-program-status={programStatus.state}
        className={`${markerCircle} flex items-center justify-center text-[8px] font-bold leading-none text-canvas ${mark.fill}`}>
        {mark.sign}
      </span>
    );
  }
  if (programProgress !== null && programProgress.state !== "indeterminate") {
    return <span aria-hidden="true" data-program-progress={programProgress.state}
      className={`${markerCircle} sshc-progress-ring ${progressRingColors[programProgress.state]}`}
      style={{ "--sshc-progress": `${programProgress.percent}%` } as CSSProperties} />;
  }
  if (programStatus !== null || programProgress !== null) {
    return <WorkingRowMark source={programStatus === null ? { "data-program-progress": "indeterminate" } : { "data-program-status": "working" }} />;
  }
  return <span aria-hidden="true" className={`${markerCircle} ${sessionMarkerClass(session, unread)}`} />;
}

// WorkingRowMark は、プログラムがどこまでか分からないまま作業しているあいだの印である。形と動きは WorkingMark と同じ
// （index.css の .sshc-working-mark）で、大きさと位置は行のほかの印にそろえる。部品を分けてあるのは、いつ始まった
// プログラムの印も、出たときにほかの行の印と向きと形をそろえるため。
function WorkingRowMark({ source }: { source: { "data-program-progress": "indeterminate" } | { "data-program-status": "working" } }) {
  const mark = useSharedTurn<HTMLSpanElement>();
  return <span ref={mark} aria-hidden="true" {...source} className={`${markerCircle} sshc-working-mark bg-accent text-accent`} />;
}
