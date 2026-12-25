import type { TerminalSession } from "../api/terminalSessions";
import { runningProgramStatus, type SeenProgramStatus, type ShownProgramStatus } from "./programStatus";
import type { UnreadSessions } from "./terminalNotifications";

// CloseConcern は、閉じる前の確認で知らせる、失うものである。program は、作業中・待っている・まだ見ていない結果のある
// プログラム、unread はまだ見ていない知らせがあること。Claude Code が依頼を終えたあとに残したシェル（開発用の
// サーバーなど）も、閉じると止まるので、行には出していなくても作業中として知らせる。
export type CloseConcern = { program: ShownProgramStatus | null; unread: boolean };

// closeConcernOf は、session を閉じると失うものを返す。何も動いておらず、見ていないものも無ければ null。
// 終わったセッションも null。
export function closeConcernOf(session: TerminalSession, { unreadBySession, seenProgramStatus }: {
  unreadBySession: UnreadSessions;
  seenProgramStatus: SeenProgramStatus;
}): CloseConcern | null {
  if (session.exited !== undefined) return null;
  const program = runningProgramStatus(session, seenProgramStatus);
  const unread = unreadBySession.has(session.id);
  return program === null && !unread ? null : { program, unread };
}
