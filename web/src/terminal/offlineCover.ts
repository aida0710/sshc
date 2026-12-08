import type { TerminalSession } from "../api/terminalSessions";
import { reconnectAwaitsInput } from "./sessionStatus";
import type { StreamLink } from "./streamLink";

// OfflineCover は、ターミナルが接続の都合で今は生きていない理由である。あるあいだ、ターミナルは最後の画面を薄くし、
// 理由と操作を1つの知らせ（TerminalOfflinePill）で重ねる。画面は生きているように見えず、同じことを帯とカードでは言わない。
export type OfflineCover =
  // この画面と sshcエンジンのあいだが切れ、次の再接続を待っている。
  | { kind: "link-waiting"; attempt: number; seconds: number }
  // この画面と sshcエンジンのあいだをつなぎ直している。
  | { kind: "link-connecting"; attempt: number }
  // ユーザーが再試行を止めた。セッションは sshcエンジンに残っている。
  | { kind: "link-stopped" }
  // sshcエンジンが、切れた SSH の接続をつなぎ直している。
  | { kind: "reconnecting" };

// offlineCoverFor は、セッションと、この画面のリンクの状態から、ターミナルを覆う理由を決める。無ければ null。
//
// 覆わない場合:
// - 終わったセッション。理由と操作は、終わりのカードが言う。
// - 初めてつなぐあいだ。すぐ済むので、知らせを出すとちらつく。
// - sshcエンジンにセッションがもう無い。待っても戻らないので、帯で言う。
// - 再接続の途中で、ターミナルに打つ答え（パスワード、ホスト鍵の問い）を待っている。ターミナルを読めて打てる
//   ままにする。
export function offlineCoverFor(session: TerminalSession, link: StreamLink): OfflineCover | null {
  if (session.exited !== undefined) return null;
  switch (link.phase) {
    case "waiting":
      return { kind: "link-waiting", attempt: link.attempt, seconds: link.seconds };
    case "connecting":
      if (link.attempt > 1) return { kind: "link-connecting", attempt: link.attempt };
      break;
    case "stopped":
      return link.gone ? null : { kind: "link-stopped" };
    case "live":
      break;
  }
  if (session.state === "reconnecting" && session.hostKeyQuestion === undefined && !reconnectAwaitsInput(session)) {
    return { kind: "reconnecting" };
  }
  return null;
}
