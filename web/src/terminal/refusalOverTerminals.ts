import type { ApiError } from "../api/client";
import { keptTerminalUsable, type ShownTerminals } from "./keptTerminals";
import type { TerminalSessionsState } from "./sessions";

// fixedByUserReasons は、待っても通らず、ユーザーが直すまで続く、SSH の接続の失敗の理由である
// （internal/httpserver の remoteEngineConnectFailure）。
const fixedByUserReasons: ReadonlySet<string> = new Set([
  "prompt_unavailable", "authentication_rejected",
  "host_key_unknown", "host_key_changed", "host_key_revoked", "host_key_declined",
  "known_hosts_symlink", "known_hosts_outside_workspace",
]);

export type RefusalOverTerminals = {
  refusal: ApiError;
  // screenKept は、ターミナルの画面を描いたまま残し、断りをその上のモーダルで出すかである。false なら、画面を隠して
  // パネルに替える。
  screenKept: boolean;
};

// refusalOverTerminals は、ターミナルの領域に出す断り（RunTargetRefusalPanel）と、その出し方を返す。断られていなければ
// null。
//
// 出しているセッションがあり、接続が切れただけなら、最後の画面と読んでいる会話を後ろに残す。つながれば、同じ所から
// 続けられる。戻ってきた実行先に届かず、一覧をまだ受け取っていないときも、前に開いていたターミナル（kept）が出ているので、
// 同じにする。ほかのセッションを選んで戻って届かなかったときも、選んだことは断られた時点で終わり、つながったあとに出るのは
// 前に開いていたターミナルなので、分けない。パネルで直すもの（Vault、更新、ホスト鍵など）と、ユーザーが新しいセッションを開こうとして断られたときは、
// 後ろに残す画面が無いか、今の設定では使えないので、画面を隠す。
export function refusalOverTerminals(
  { remoteRefusal, openingRefused, listReceived, sessions }: Pick<TerminalSessionsState, "remoteRefusal" | "openingRefused" | "listReceived" | "sessions">,
  { activeSessionId, kept }: { activeSessionId: string | null; kept: Pick<ShownTerminals, "sessions" | "splitView"> | undefined },
): RefusalOverTerminals | null {
  if (remoteRefusal === null) return null;
  const sessionShown = listReceived ? sessions.some((session) => session.id === activeSessionId) : keptTerminalUsable({ kept, jumpingTo: null });
  return { refusal: remoteRefusal, screenKept: sessionShown && !openingRefused && mayRecoverByWaiting(remoteRefusal) };
}

// mayRecoverByWaiting は、断りが、接続先に届かなかっただけのものかである。
function mayRecoverByWaiting(refusal: ApiError): boolean {
  if (refusal.code === "remote_engine_unreachable") return true;
  return refusal.code === "remote_engine_connect_failed" && !fixedByUserReasons.has(refusal.problem?.reason ?? "");
}
