import type { ShortcutAction } from "../keyconfig/bindings";

// The shortcut actions that act on one terminal. The command palette runs them too, and it is not inside the
// terminal the way a key press is, so each terminal lists what it does under its session here.
export const terminalActionNames = [
  "terminalSearch", "copy", "paste", "previousPrompt", "nextPrompt",
  "increaseFontSize", "decreaseFontSize", "resetFontSize", "quickCommands",
] as const satisfies readonly ShortcutAction[];

export type TerminalAction = (typeof terminalActionNames)[number];

// TerminalActions は、ショートカットの操作に、ターミナルの外から送ったものを見せる showNewestRows を足したもの。
// Quick Commands と一斉に送るパネルは sshcエンジンの API で送り、ターミナルの入力を通らないので、送ったあとで
// これを呼んで、上へスクロールしていれば一番下へ戻す。openSnippetInQuickCommands は、スニペットを1つ選んだ形で
// クイックコマンドを開く。
export type TerminalActions = Record<TerminalAction, () => void> & {
  showNewestRows: () => void;
  openSnippetInQuickCommands: (snippetId: string) => void;
};

const actionsBySession = new Map<string, TerminalActions>();

// registerTerminalActions lists what a terminal does for its session, and returns what takes it off the list.
export function registerTerminalActions(sessionId: string, actions: TerminalActions): () => void {
  actionsBySession.set(sessionId, actions);
  return () => {
    if (actionsBySession.get(sessionId) === actions) actionsBySession.delete(sessionId);
  };
}

export function runTerminalAction(sessionId: string, action: TerminalAction): void {
  actionsBySession.get(sessionId)?.[action]();
}

// openSnippetInQuickCommandsOf は、セッションのターミナルで、スニペット snippetId を選んだクイックコマンドを開く。
export function openSnippetInQuickCommandsOf(sessionId: string, snippetId: string): void {
  actionsBySession.get(sessionId)?.openSnippetInQuickCommands(snippetId);
}

// showNewestRowsOf は、セッションのターミナルが上へスクロールしていれば一番下へ戻す。開いていなければ何もしない。
export function showNewestRowsOf(sessionId: string): void {
  actionsBySession.get(sessionId)?.showNewestRows();
}
