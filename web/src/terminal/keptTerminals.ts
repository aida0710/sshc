import type { TerminalSession, TerminalSessionsApi } from "../api/terminalSessions";
import type { SplitViewController } from "../splitView/useSplitView";
import type { HostSettings } from "./hostSettings";

// ShownTerminals is what a run target's terminals are drawn from: its sessions, how they are split and its API.
export type ShownTerminals = {
  runTarget: string | null;
  sessions: TerminalSession[];
  splitView: SplitViewController;
  api: Pick<TerminalSessionsApi, "terminalStreamTicket" | "streamPath" | "terminalSessionDirectory" | "terminalSessionConversation" | "terminalSessionConversationImage" | "attachTerminalSessionConversationImage">;
} & HostSettings;

// KeptTerminals は、ほかの実行先を出しているあいだも残しておくターミナルを、実行先（このマシンは null）ごとに持つ。
export type KeptTerminals = Map<string | null, ShownTerminals>;

export type KeptTerminalChoice = {
  // kept は、今の実行先で前に開いていたターミナル。初めて選んだ実行先には無い。
  kept: Pick<ShownTerminals, "sessions" | "splitView"> | undefined;
  // jumpingTo は、セッションを選んで開いている途中の、そのセッション。
  jumpingTo: string | null;
};

// keptTerminalUsable は、今の実行先の一覧が届く前から、前に開いていたターミナル（kept）を出して、打てるようにするかを返す。
// 残したターミナルは入出力がつながったままなので、一覧を待たせると、そのあいだに打った文字がどこにも届かないか、見えない。
//
// セッションを選んで開いている途中は、前に開いていたものが先に出る。選んだものと違えば、選んだものが出るまで打たせない。
export function keptTerminalUsable({ kept, jumpingTo }: KeptTerminalChoice): boolean {
  if (kept === undefined) return false;
  const { activeSessionId } = kept.splitView.state;
  if (jumpingTo !== null && jumpingTo !== activeSessionId) return false;
  return kept.sessions.some((session) => session.id === activeSessionId);
}
