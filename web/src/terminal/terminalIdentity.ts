import type { IDisposable, Terminal } from "@xterm/xterm";
import { terminalVersionReplies } from "../rules/terminalIdentity.generated";

// TerminalIdentity は、中のプログラムに伝えるターミナルの名前（プリセットの terminal.terminalIdentity）である。sshc は
// 既定で、設定には書かない。
type ChosenIdentity = keyof typeof terminalVersionReplies;
export type TerminalIdentity = "sshc" | ChosenIdentity;

export const defaultTerminalIdentity = "sshc" satisfies TerminalIdentity;

export const terminalIdentities: readonly TerminalIdentity[] = [defaultTerminalIdentity, ...(Object.keys(terminalVersionReplies) as ChosenIdentity[])];

type StoredTerminalIdentity = { terminalIdentity?: ChosenIdentity };

export function terminalIdentityOf(settings: { terminalIdentity?: ChosenIdentity | undefined }): TerminalIdentity {
  return settings.terminalIdentity ?? defaultTerminalIdentity;
}

export function storedTerminalIdentity(identity: TerminalIdentity): StoredTerminalIdentity {
  return identity === defaultTerminalIdentity ? {} : { terminalIdentity: identity };
}

type TerminalIdentityOptions = {
  identity(): TerminalIdentity;
  // replaying は、流し直している履歴かどうか。履歴の中の問い合わせには、とうに答えてある。
  replaying(): boolean;
  reply(sequence: string): void;
};

// attachTerminalIdentity は、名前とバージョンの問い合わせ（XTVERSION、CSI > 0 q）に、ユーザーが選んだターミナルの名前で
// 答える。環境変数の届かない SSH の接続先のプログラムも、この答えで名前を知る。選んでいなければ xterm.js が答える。
export function attachTerminalIdentity(view: Terminal, { identity, replaying, reply }: TerminalIdentityOptions): IDisposable {
  return view.parser.registerCsiHandler({ prefix: ">", final: "q" }, (parameters) => {
    const current = identity();
    // 0 のほかは、この問い合わせではない。
    if (current === defaultTerminalIdentity || (parameters[0] ?? 0) !== 0) return false;
    if (!replaying()) reply(`\u001bP>|${terminalVersionReplies[current]}\u001b\\`);
    return true;
  });
}
