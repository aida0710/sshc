import type { components } from "../api/schema";
import type { Translate } from "../i18n/context";
import type { MessageKey } from "../i18n/messages";

export type ConnectionProgress = components["schemas"]["TerminalConnectionProgress"];

type StageKeys = { withTarget: MessageKey; withoutTarget: MessageKey };

const stageKeys: Record<ConnectionProgress["phase"], StageKeys> = {
  dialing: { withTarget: "terminal.progressDialing", withoutTarget: "terminal.progressDialingHere" },
  host_key: { withTarget: "terminal.progressHostKey", withoutTarget: "terminal.progressHostKeyHere" },
  authenticating: { withTarget: "terminal.progressAuthenticating", withoutTarget: "terminal.progressAuthenticatingHere" },
  authenticated: { withTarget: "terminal.progressAuthenticated", withoutTarget: "terminal.progressAuthenticatedHere" },
  opening_session: { withTarget: "terminal.progressOpeningSession", withoutTarget: "terminal.progressOpeningSession" },
};

// connectionStageText は、sshc エンジンが報告した接続の段階を1行の文にする。
// ターミナルのセッションと SFTP のタブが、接続を待つあいだに同じ言い方で出す。何段目かは、踏み台があるときだけ言う。
// nameShown は、文のすぐ上か隣にもう出ている名前で、同じ名前は文でくり返さない。
export function connectionStageText(t: Translate, progress: ConnectionProgress, nameShown = ""): string {
  const target = progress.alias || `${progress.user}@${progress.hostName}`;
  const { withTarget, withoutTarget } = stageKeys[progress.phase];
  const stage = target === nameShown ? t(withoutTarget) : t(withTarget, { target });
  return progress.hops > 1 ? `${stage} · ${progress.hop}/${progress.hops}` : stage;
}
