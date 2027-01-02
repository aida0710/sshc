import type { TerminalSession } from "../api/terminalSessions";
import { runTargetName } from "../api/runTargetNames";
import { isDirectDestination } from "../connections/directDestination";
import type { Translate } from "../i18n/context";
import { programLabel } from "./programLooks";

// TerminalTitleParts は、セッションの名前を、濃く出す部分と淡く出すフォルダに分けたものである。sshc エンジンが
// 前面のプログラムとフォルダから作った名前（titleSource が program）だけが、フォルダを持つ。
export type TerminalTitleParts = { name: string; directory: string };

export function terminalTitleParts(session: TerminalSession): TerminalTitleParts {
  const presentation = session.presentation;
  if (presentation?.titleSource === "program" && presentation.program !== undefined) {
    return { name: programLabel(presentation.program), directory: presentation.directory ?? "" };
  }
  return { name: presentation?.displayTitle ?? session.title, directory: "" };
}

// isNamedAfterConnection は、画面に出すセッションの名前が接続名か。名前の由来を持たないセッション（sshc エンジンが
// まだ読んでいない）は、名前を接続名と比べる。
function isNamedAfterConnection(session: TerminalSession): boolean {
  if (session.presentation === undefined) return session.kind === "ssh" && session.title === session.alias;
  return session.presentation.titleSource === "connection";
}

// sessionNameFont は、セッションの名前の字体。接続名は名前の字体で、プログラムやユーザーが付けた名前は画面の字体で出す。
export function sessionNameFont(session: TerminalSession): string {
  return isNamedAfterConnection(session) ? "font-name" : "";
}

// terminalDisplayTitle は、セッションの名前を1つの文にする。読み上げ、ブラウザのタブ、検索、知らせに使う。
export function terminalDisplayTitle(session: TerminalSession): string {
  const { name, directory } = terminalTitleParts(session);
  return directory === "" ? name : `${name} ${directory}`;
}

// Where the session talks to: the alias for ssh, the machine itself for a
// shell. A shell runs on the machine of the engine that opened it: this
// machine ("localhost"), or a remote session's engine, named by its alias
// (engine). Screens that have a translator show "localhost" in the person's
// language; layout code keeps the bare word as the pane's alias.
export function terminalSubtitle(session: TerminalSession, translate?: Translate, engine: string | null = null): string {
  if (session.kind === "ssh") return session.alias ?? session.title;
  if (engine !== null) return runTargetName(engine);
  return translate === undefined ? "localhost" : translate("terminal.localhost");
}

// savedConnectionOf is the connection name an SSH session was opened with. A session opened on a user@host[:port] has
// none, so nothing can be read or saved through a connection for it (SFTP, a port forward kept in its Host block).
export function savedConnectionOf(session: Pick<TerminalSession, "kind" | "alias">): string | undefined {
  if (session.kind !== "ssh" || session.alias === undefined || isDirectDestination(session.alias)) return undefined;
  return session.alias;
}
