import type { TerminalSession } from "../api/terminalSessions";

// claudeCodeAwaitsAnswer は、Claude Code が、許可の確認や問いへの答えを待っているかを返す。待っているあいだに
// ターミナルへ送ったものは、その確認が受け取る。認証が必要なこと（auth）も同じ blocked で報告されるが、確認は出ず、
// 入力欄をそのまま使える（2.1.357 で確認）。
export function claudeCodeAwaitsAnswer(status: TerminalSession["programStatus"]): boolean {
  return status?.state === "blocked" && status.kind !== "auth";
}
