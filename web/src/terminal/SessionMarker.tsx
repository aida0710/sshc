import type { CSSProperties } from "react";
import type { TerminalSession } from "../api/terminalSessions";
import type { ProgramProgress } from "./programProgress";
import type { ShownProgramStatus } from "./programStatus";
import { WorkingMark } from "../ui/WorkingMark";
import { sessionMarkerClass, sessionWaitsForConnection } from "./sessionStatus";

// つながりを示す点は、プログラムの状態の印と同じ12pxの丸の中に描く。点の代わりに印が出ても、行の名前が動かず、一覧で
// 大きさがそろうためである。丸は、名前の18pxの行の真ん中に、半端の無い位置で置く。半端だと、1倍の画面でブラウザが行より
// 下に描く。字が行のどこに描かれるかはOSの字体で決まる。測ると、AndroidとWindowsでは丸の真ん中から1px以内で、
// 画素の細かいLinuxだけが字を1px上に描く。
const markerCircle = "mt-[3px] size-3 shrink-0 rounded-full";

// つながっていて、知らせることの無いセッションの点。何もしなくてよい行なので、許可待ち・失敗・作業中の印より先に目に
// 入らないよう、印の丸の真ん中に小さく薄く描く。印の大きさは変えないので、状態が替わっても行の名前は動かない。
const idleDot = "bg-ink-faint/60 bg-clip-content p-[3px]";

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
  // 未読になる・既読になるときは、点の色を color の長さ（0.15秒）で変える。位置は動かさない。
  const dot = !unread && session.state === "connected" ? idleDot : sessionMarkerClass(session, unread);
  return <span aria-hidden="true" className={`${markerCircle} transition-[background-color,box-shadow] ${dot}`} />;
}

const workingRowMarkTones = { accent: "text-accent", notice: "text-notice-ink" } as const;

// WorkingRowMark は、どこまでか分からないまま進んでいるあいだの印である。大きさと位置を、行のほかの印にそろえる。
function WorkingRowMark({ tone, source }: {
  tone: keyof typeof workingRowMarkTones;
  source: { "data-program-progress": "indeterminate" } | { "data-program-status": "working" } | { "data-connection": "waiting" };
}) {
  return <WorkingMark {...source} className={`${markerCircle} ${workingRowMarkTones[tone]}`} />;
}
