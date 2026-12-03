import type { TerminalSession } from "../api/terminalSessions";
import { inspectTerminalPaste } from "./pasteGuard";
import type { StreamLink } from "./streamLink";

// ComposerSend is what the phone's text box does with its text when it is sent.
// Text goes through the same path as a paste, so a program that enabled
// bracketed paste (Claude Code, Codex, most shells) gets it as one piece, and
// text a paste would have to confirm (line breaks, control characters) is
// confirmed the same way before anything is sent.
export type ComposerSend =
  // Nothing typed: press Enter, which answers a highlighted choice.
  | { kind: "enter" }
  // Send the text as a paste, then press Enter.
  | { kind: "paste"; text: string }
  // Ask first, as for a risky paste; send and press Enter only if accepted.
  | { kind: "confirm"; text: string };

// pressesEnterOnly is whether sending this text is a press of Enter: nothing typed.
export function pressesEnterOnly(text: string): boolean {
  return text === "";
}

// bracketedPaste は、ターミナルのプログラムが bracketed paste を有効にしているか。有効なら文は1つの貼り付けとして
// 届き、改行では何も実行されないので、入力欄で打った改行は尋ねずに送る。制御文字（貼り付けを途中で終わらせうる）と
// 双方向制御文字（入力欄で見える順と送る順を食い違わせる）は、有効でも尋ねる。
export function planComposerSend(text: string, { bracketedPaste }: { bracketedPaste: boolean }): ComposerSend {
  if (pressesEnterOnly(text)) return { kind: "enter" };
  const { risks } = inspectTerminalPaste(text);
  const asked = bracketedPaste ? risks.filter((risk) => risk !== "line-break") : risks;
  return asked.length > 0 ? { kind: "confirm", text } : { kind: "paste", text };
}

// ComposerSendBlock is why the text box cannot send now, and so what the person has to do; it keeps the text.
// The text is never sent by itself once connected: a reconnect opens another shell than the one it was written for.
export type ComposerSendBlock =
  // The engine or the browser's link is still trying to connect.
  | "wait-for-connection"
  // The connection ended and the person can open it again.
  | "reconnect-first"
  // There is nothing left to connect to.
  | "session-ended";

// composerSendBlock is why the text box cannot send to this session now, or null when it can. Before a session is
// connected the engine drops input, except an answer to an authentication prompt it waits on (Session.Write).
export function composerSendBlock(session: TerminalSession, link: StreamLink): ComposerSendBlock | null {
  if (session.state === "exited") return session.kind === "ssh" ? "reconnect-first" : "session-ended";
  if (link.phase === "stopped") return link.gone ? "session-ended" : "reconnect-first";
  if (link.phase !== "live") return "wait-for-connection";
  return session.state === "connected" || session.awaitingPrompt === true ? null : "wait-for-connection";
}
