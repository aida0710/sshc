import type { IDisposable, Terminal } from "@xterm/xterm";

// maxCapabilitiesPerQuery は、1つの問い合わせで答える名前の数である。vim は1つずつ、neovim は4つを並べて尋ねる。
// プログラムの出力が、打った入力として戻る答えを際限なく増やせないようにする。
const maxCapabilitiesPerQuery = 64;

// terminalCapabilities は、XTGETTCAP に答える terminfo・termcap の名前と値である。null は、値の無い（あるかどうかだけの）
// もの。TERM（xterm-256color）の terminfo が言わない 24ビット色と、色の数だけを答え、残りはプログラムの手元の
// terminfo に任せる。
//
// クリップボードへの書き込み（Ms）は答えない。答えると neovim は OSC 52 をクリップボードに使い、貼り付けでは、sshc が
// 答えない読み取りの問い合わせの返事を待って止まる。
const terminalCapabilities: ReadonlyMap<string, string | null> = new Map([
  ["TN", "xterm-256color"],
  ["name", "xterm-256color"],
  ["Co", "256"],
  ["colors", "256"],
  ["RGB", null],
  ["Tc", null],
  ["setrgbf", "\\E[38:2::%p1%d:%p2%d:%p3%dm"],
  ["setrgbb", "\\E[48:2::%p1%d:%p2%d:%p3%dm"],
]);

function hexadecimal(text: string): string {
  return [...text].map((character) => character.charCodeAt(0).toString(16).padStart(2, "0")).join("");
}

const capabilityAnswers: ReadonlyMap<string, string> = new Map([...terminalCapabilities].map(([name, value]) =>
  [hexadecimal(name), value === null ? hexadecimal(name) : `${hexadecimal(name)}=${hexadecimal(value)}`]));

type CapabilityReportOptions = {
  replaying(): boolean;
  reply(sequence: string): void;
};

// attachTerminalCapabilityReport は、ターミナルの機能の問い合わせ（XTGETTCAP、DCS + q）に答える。xterm.js は答えない。
// 名前ごとに分けて返す。neovim は、1つの返事から1つの名前だけを読む。
export function attachTerminalCapabilityReport(view: Terminal, { replaying, reply }: CapabilityReportOptions): IDisposable {
  return view.parser.registerDcsHandler({ intermediates: "+", final: "q" }, (data) => {
    if (replaying()) return true;
    for (const name of data.split(";", maxCapabilitiesPerQuery)) {
      const answer = capabilityAnswers.get(name.toLowerCase());
      reply(answer === undefined ? "\u001bP0+r\u001b\\" : `\u001bP1+r${answer}\u001b\\`);
    }
    return true;
  });
}
