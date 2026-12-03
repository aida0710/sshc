import type { Terminal } from "@xterm/xterm";

type WaitedTerminal = Pick<Terminal, "onWriteParsed" | "buffer" | "rows">;

// waitForOutput は、ターミナルが次の出力を描き、until が true を返すまで待つ。limitMs までに来なければ false。
// 送ったキーをプログラムが受け取って描き直したことを確かめるのに使う。待ち始めてから送ること（先に送ると、
// 描き直しを取り逃がす）。
export function waitForOutput(view: WaitedTerminal, limitMs: number, until: () => boolean = () => true): Promise<boolean> {
  return new Promise((resolve) => {
    const settle = (reached: boolean) => {
      clearTimeout(limit);
      parsed.dispose();
      resolve(reached);
    };
    const limit = setTimeout(() => settle(false), limitMs);
    const parsed = view.onWriteParsed(() => {
      if (until()) settle(true);
    });
  });
}

// shownScreenText は、ターミナルのいちばん下の1画面ぶんの文字を返す。さかのぼって読んでいても、プログラムが
// いま描いている画面を返す。
export function shownScreenText(view: WaitedTerminal): string {
  const buffer = view.buffer.active;
  const lines: string[] = [];
  for (let row = 0; row < view.rows; row += 1) {
    lines.push(buffer.getLine(buffer.baseY + row)?.translateToString(true) ?? "");
  }
  return lines.join("\n");
}
