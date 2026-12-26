import type { components } from "../api/schema";
import type { TerminalSession } from "../api/terminalSessions";
import type { Translate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";
import { sessionShowsDestination } from "./sessionStatus";
import { settledProgramStatus } from "./settledProgramStatus";

// What a program inside the terminal said it is doing (OSC 7501), as the engine
// keeps it: the record that most needs the user.
export type ProgramStatus = components["schemas"]["TerminalProgramStatus"];

// ShownProgramStatus is a status a row shows. An idle program shows nothing.
export type ShownProgramStatus = ProgramStatus & { state: Exclude<ProgramStatus["state"], "idle"> };

// SeenProgramStatus is, per session, the newest program status version this
// browser has had on screen with the session. A done or failed result newer
// than that has not been seen.
export type SeenProgramStatus = ReadonlyMap<string, number>;

// rowProgramStatus is the program status a session's row shows in place of its
// destination, or null. A session that is connecting, has a problem or has ended
// shows that instead. Working and blocked show while they last; done and error
// until the session has been on screen since; idle never.
// Claude Code がバックグラウンドのシェルだけを残していれば、作業中ではなく、依頼を終えた・止めたことに従う
// （settledProgramStatus）。
export function rowProgramStatus(session: TerminalSession, seen: SeenProgramStatus): ShownProgramStatus | null {
  return shownProgramStatus(session, settledProgramStatus(session), seen);
}

// runningProgramStatus は、rowProgramStatus と同じ選び方を、バックグラウンドのシェルも含めた記録でする。閉じると一緒に
// 止まるものを知らせるときに使う。
export function runningProgramStatus(session: TerminalSession, seen: SeenProgramStatus): ShownProgramStatus | null {
  return shownProgramStatus(session, session.programStatus, seen);
}

// unfinishedProgramStatus は、止めると途中で終わるプログラム（作業中か、ユーザーを待っているもの）の状態である。終えた
// 結果は、見ていなくても、止めて失うものではないので含めない。
export function unfinishedProgramStatus(session: TerminalSession): ShownProgramStatus | null {
  const status = runningProgramStatus(session, new Map());
  return status?.state === "working" || status?.state === "blocked" ? status : null;
}

function shownProgramStatus(session: TerminalSession, status: ProgramStatus | undefined, seen: SeenProgramStatus): ShownProgramStatus | null {
  if (status === undefined || !sessionShowsDestination(session)) return null;
  switch (status.state) {
    case "working":
    case "blocked":
      return { ...status, state: status.state };
    case "done":
    case "error":
      return status.version > (seen.get(session.id) ?? 0) ? { ...status, state: status.state } : null;
    case "idle":
      return null;
  }
}

const blockedLabels: Record<NonNullable<ProgramStatus["kind"]> | "none", MessageKey> = {
  permission: "terminal.programStatusPermission",
  question: "terminal.programStatusQuestion",
  auth: "terminal.programStatusAuth",
  none: "terminal.programStatusBlocked",
};

function programStatusLabel(t: Translate, status: ShownProgramStatus): string {
  switch (status.state) {
    case "blocked":
      return t(blockedLabels[status.kind ?? "none"]);
    case "working":
      return status.progress === undefined
        ? t("terminal.programStatusWorking")
        : t("terminal.programStatusWorkingPercent", { percent: String(status.progress) });
    case "done":
      return t("terminal.programStatusDone");
    case "error":
      return t("terminal.programStatusFailed");
  }
}

// programStatusText is the row's second line: the state, then what the program
// said about it (its message, or its title when it sent none).
export function programStatusText(t: Translate, status: ShownProgramStatus): string {
  const label = programStatusLabel(t, status);
  const said = status.message ?? status.title;
  return said === undefined ? label : `${label} · ${said}`;
}

// programStateLabel は、記録の状態だけを言う。作業中の進み具合の数は言わない。カードは進み具合を棒と数で別に出す。
export function programStateLabel(t: Translate, status: ProgramStatus): string {
  switch (status.state) {
    case "idle":
      return t("terminal.programStatusIdle");
    case "working":
      return t("terminal.programStatusWorking");
    default:
      return programStatusLabel(t, { ...status, state: status.state });
  }
}

// プログラムが OSC 7501 の app で名乗る ID のうち、製品の名前で呼ぶもの。ほかは名乗ったとおりに出す。
const programNames: Readonly<Record<string, string>> = {
  "claude-code": "Claude Code",
  "gemini-cli": "Gemini CLI",
};

// programName は、プログラムが名乗った ID（app）を、画面で呼ぶ名前にする。
export function programName(app: string): string {
  return programNames[app] ?? app;
}

const tones: Record<ProgramStatus["state"], string> = {
  idle: "text-ink-faint",
  blocked: "text-notice-ink",
  working: "text-accent",
  done: "text-live",
  error: "text-danger",
};

export function programStatusTone(status: ProgramStatus): string {
  return tones[status.state];
}
