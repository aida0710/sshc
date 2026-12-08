import { useMemo } from "react";
import type { TerminalSession } from "../api/terminalSessions";
import type { TerminalWorkspace } from "../api/terminalWorkspaces";
import { useTranslate } from "../i18n/context";
import { interfaceState, useThisMachineSettings } from "../settings/settingsStore";
import { activityNeedsAttention, activitySessions, type ActivitySession, type RunTargetActivitySource } from "./sessionActivity";
import type { UnreadSessions } from "./terminalNotifications";
import type { RunTargetSessions } from "./useOtherRunTargetSessions";
import { seenOn, type SeenProgramStatusByRunTarget } from "./useSeenProgramStatus";

const noUnread: UnreadSessions = new Set();

// useActivitySources は、状態ごとの並びに出すセッションを、sshc エンジンごとにまとめる。先頭が画面の選んでいる
// エンジンで、ほかのエンジンはリモートセッションの一覧の読み（useOtherRunTargetSessions）から取る。まだ見ていない
// 通知は、選んでいるエンジンのものしかこのブラウザは知らない。
export function useActivitySources({ runTarget, sessions, workspaces, unread, seenByRunTarget, others }: {
  runTarget: string | null;
  sessions: readonly TerminalSession[];
  workspaces: readonly TerminalWorkspace[];
  unread: UnreadSessions;
  seenByRunTarget: SeenProgramStatusByRunTarget;
  others: readonly RunTargetSessions[];
}): readonly RunTargetActivitySource[] {
  return useMemo(() => [
    { runTarget, sessions, workspaces, unread, seenProgramStatus: seenOn(seenByRunTarget, runTarget) },
    // 選び直す前に始めた読みが、選び直したあとに届くと、選んでいるエンジンが others にも入る。同じセッションを
    // 2行にしないよう、選んでいるエンジンは others から読まない。
    ...others
      .filter((other) => other.runTarget !== runTarget)
      .map((other) => ({ ...other, unread: noUnread, seenProgramStatus: seenOn(seenByRunTarget, other.runTarget) })),
  ], [others, runTarget, seenByRunTarget, sessions, unread, workspaces]);
}

// useShowsHiddenWorkspaces は、隠したワークスペースもサイドバーに出すと選んでいるか。
function useShowsHiddenWorkspaces(): boolean {
  return interfaceState(useThisMachineSettings().document, "showHiddenTerminalWorkspaces") === "true";
}

// useActivityNeedsAttention は、待っているか失敗したセッションが、どこかのエンジンにあるか。畳んだサイドバーの
// 開くボタンに点を出すのに使う。サイドバーに出さないもの（隠したワークスペース）は数えない。
export function useActivityNeedsAttention(sources: readonly RunTargetActivitySource[]): boolean {
  const t = useTranslate();
  const showHidden = useShowsHiddenWorkspaces();
  return useMemo(() => activitySessions({ sources, showHidden, t }).some(activityNeedsAttention), [showHidden, sources, t]);
}

// useSelectedRunTargetActivity は、画面の選んでいるエンジン（sources の先頭）のセッションを、サイドバーと同じ順
// （ワークスペースの順）で、状態ごとの並びの行の形にする。スマホのセッションの全体表示が並べる。
export function useSelectedRunTargetActivity(sources: readonly RunTargetActivitySource[]): readonly ActivitySession[] {
  const t = useTranslate();
  const showHidden = useShowsHiddenWorkspaces();
  const selected = sources[0];
  return useMemo(() => selected === undefined ? [] : activitySessions({ sources: [selected], showHidden, t }), [selected, showHidden, t]);
}
