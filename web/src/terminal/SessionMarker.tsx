import type { CSSProperties } from "react";
import type { TerminalSession } from "../api/terminalSessions";
import type { ProgramProgress } from "./programProgress";
import type { ShownProgramStatus } from "./programStatus";
import { useSharedTurn } from "../ui/useSharedTurn";
import { sessionMarkerClass, sessionWaitsForConnection } from "./sessionStatus";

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
// その分だけ埋めた輪で。読み上げには行の状態の文が同じことを伝えるので、印は読み上げから隠す。
//
// 進んでいる最中で、どこまでかが分からないもの（プログラムの作業中、接続を待っているあいだ）は、回りながら形を
// 変える印にそろえる。色は、作業中がさし色、接続を待つあいだが注意の色である。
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
    // にじみは、輪を包むこの要素に付ける（index.css の .sshc-progress-ring-glow）。進んだ割合は、中の輪が受け継ぐ。
    return (
      <span aria-hidden="true" data-program-progress={programProgress.state}
        className={`${markerCircle} sshc-progress-ring-glow ${progressRingColors[programProgress.state]}`}
        style={{ "--sshc-progress": `${programProgress.percent}%` } as CSSProperties}>
        <span className="sshc-progress-ring block size-full rounded-full" />
      </span>
    );
  }
  if (programStatus !== null || programProgress !== null) {
    return <WorkingRowMark tone="accent" source={programStatus === null ? { "data-program-progress": "indeterminate" } : { "data-program-status": "working" }} />;
  }
  if (!unread && sessionWaitsForConnection(session)) return <WorkingRowMark tone="notice" source={{ "data-connection": "waiting" }} />;
  // 未読になる・既読になるときは、点の色だけを短く（0.15秒）変える。形と位置は動かさない。
  return <span aria-hidden="true" className={`${markerCircle} transition-[background-color,box-shadow] duration-150 ease-out ${sessionMarkerClass(session, unread)}`} />;
}

const workingRowMarkTones = { accent: "bg-accent text-accent", notice: "bg-notice-ink text-notice-ink" } as const;

// WorkingRowMark は、どこまでか分からないまま進んでいるあいだの印である。形と動きは WorkingMark と同じ
// （index.css の .sshc-working-mark）で、大きさと位置は行のほかの印にそろえる。部品を分けてあるのは、いつ出た
// 印も、出たときにほかの行の印と向きと形をそろえるため。
function WorkingRowMark({ tone, source }: {
  tone: keyof typeof workingRowMarkTones;
  source: { "data-program-progress": "indeterminate" } | { "data-program-status": "working" } | { "data-connection": "waiting" };
}) {
  const mark = useSharedTurn<HTMLSpanElement>();
  return <span ref={mark} aria-hidden="true" {...source} className={`${markerCircle} sshc-working-mark ${workingRowMarkTones[tone]}`} />;
}
