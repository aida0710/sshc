import type { TerminalSession } from "../api/terminalSessions";
import { reconnectAwaitsInput } from "./sessionStatus";
import type { StreamLink } from "./streamLink";

// OfflineCover は、ターミナルが今は生きていない理由である。あるあいだ、ターミナルは最後の画面を薄くし、理由と操作を
// 1つの知らせ（TerminalOfflineNotice）で重ねる。画面は生きているように見えず、同じことを帯とカードでは言わない。
// 接続を待つあいだ（link-*、reconnecting、connecting）は、つながれば外れる。終わったもの（disconnected、not-connected、
// ended、link-gone）は、ユーザーが［再接続］か［閉じる］を押すまで覆ったままにする。
export type OfflineCover =
  // この画面と sshcエンジンのあいだが切れ、次の再接続を待っている。
  | { kind: "link-waiting"; attempt: number; seconds: number }
  // この画面と sshcエンジンのあいだをつなぎ直している。
  | { kind: "link-connecting"; attempt: number }
  // ユーザーが再試行を止めた。セッションは sshcエンジンに残っている。
  | { kind: "link-stopped" }
  // sshcエンジンにセッションがもう無い（sshcエンジンを起動し直したなど）。待っても戻らない。
  | { kind: "link-gone" }
  // sshcエンジンが、切れた SSH の接続をつなぎ直している。
  | { kind: "reconnecting" }
  // 覆っていたターミナルを、［再接続］でつなぎ直している。
  | { kind: "connecting" }
  // つながっていた SSH の接続が切れたまま終わった（自動再接続をあきらめた、ユーザーが止めた、接続先が切った）。
  | { kind: "disconnected" }
  // 接続を試して、断られたか届かずに終わった（初めての接続、［再接続］、確認の要る理由〈ホスト鍵の変更、認証の
  // 拒否など〉で止めた自動再接続）。今つなげないことを言い、つながっていたかどうかは言わない。
  | { kind: "not-connected" }
  // シェルやプログラムが自分で終わった（exit など）。
  | { kind: "ended" };

// 切れた接続をつなぎ直せずに終わったことを言う、セッションの problem（sshcエンジンの決まった問題の名前）。確認の
// 要る理由で止めた自動再接続は、その理由（host_key_changed など）が problem に入るので、ここには無い。
const disconnectedProblems: ReadonlySet<string> = new Set(["reconnect_failed", "reconnect_exhausted", "reconnect_stopped"]);

// offlineCoverFor は、セッションと、この画面のリンクの状態から、ターミナルを覆う理由を決める。無ければ null。previous は、
// 前に描いたときの理由で、［再接続］でつなぎ直すあいだ覆ったままにするのに使う。
//
// 覆わない場合:
// - 初めてつなぐあいだ。すぐ済むので、知らせを出すとちらつく。
// - 再接続やつなぎ直しの途中で、ターミナルに打つ答え（パスワード、ホスト鍵の問い）を待っている。ターミナルを読めて
//   打てるままにする。
export function offlineCoverFor(session: TerminalSession, link: StreamLink, previous: OfflineCover | null = null): OfflineCover | null {
  // 終わったセッションは、リンクがどうであれ、終わったことを言う。プログラムが終わるとリンクも止まるためである。
  if (session.state === "exited" && session.exited !== undefined) return endedCover(session);
  switch (link.phase) {
    case "waiting":
      return { kind: "link-waiting", attempt: link.attempt, seconds: link.seconds };
    case "connecting":
      if (link.attempt > 1) return { kind: "link-connecting", attempt: link.attempt };
      break;
    case "stopped":
      return link.gone ? { kind: "link-gone" } : { kind: "link-stopped" };
    case "live":
      break;
  }
  if (session.state === "reconnecting" && session.hostKeyQuestion === undefined && !reconnectAwaitsInput(session)) {
    return { kind: "reconnecting" };
  }
  // ［再接続］は、終わったセッションを接続中へ戻す。明るく戻してから薄くし直さないよう、覆ったままにする。
  if (session.state === "connecting" && previous !== null && session.hostKeyQuestion === undefined && session.awaitingPrompt !== true) {
    return { kind: "connecting" };
  }
  return null;
}

function endedCover(session: TerminalSession): OfflineCover {
  if (disconnectedProblems.has(session.problem) || session.exited?.connectionLost === true) return { kind: "disconnected" };
  if (session.problem !== "") return { kind: "not-connected" };
  return { kind: "ended" };
}

// EndedCover は、終わったセッションの覆う理由である。ユーザーが［再接続］か［閉じる］を押すまで変わらない。
export type EndedCover = Extract<OfflineCover, { kind: "disconnected" | "not-connected" | "ended" | "link-gone" }>;

export function isEndedCover(cover: OfflineCover | null): cover is EndedCover {
  return cover?.kind === "disconnected" || cover?.kind === "not-connected" || cover?.kind === "ended" || cover?.kind === "link-gone";
}

// OfflineScene は、覆う理由を、ユーザーから見て1つの出来事ごとにまとめたものである。再試行のたびに、待つ・つなぐを行き来する
// あいだは同じ場面にする。知らせの中身を入れ替える動きを付けるときと、払って隠した知らせをまた出すときに使う。
export type OfflineScene = "link-retrying" | "reconnecting" | "link-stopped" | EndedCover["kind"];

export function offlineScene(cover: OfflineCover): OfflineScene {
  switch (cover.kind) {
    case "link-waiting":
    case "link-connecting":
      return "link-retrying";
    case "connecting":
      return "reconnecting";
    default:
      return cover.kind;
  }
}

// isSessionOffline は、セッションの一覧だけから見て、そのターミナルが今は生きていないか（終わった、再接続を待っている）
// である。全体表示の縮小画面を、ターミナルと同じく薄くするのに使う。この画面と sshcエンジンのつながりは見ない。
export function isSessionOffline(session: TerminalSession): boolean {
  return offlineCoverFor(session, { phase: "live" }) !== null;
}
