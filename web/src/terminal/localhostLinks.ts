import type { TerminalForward, TerminalSessionList } from "../api/terminalSessions";
import type { InterfaceSettings } from "../settings/settingsStore";

// 別のマシンのターミナルに出た localhost のリンク（開発サーバーの http://localhost:5173 など）は、そのマシンの
// ポートを指す。そのまま開くと、ブラウザのマシンの同じポートへ行ってしまう。そこで、そのセッションにローカル転送を
// 足し、このマシンの空いたポートで開く。ここは、その判断と、アドレスの組み立てだけを持つ。

// LocalhostLink は、転送して開ける localhost のリンクである。destination は転送先（リンクに書かれたホストとポート）。
export type LocalhostLink = { destination: string; port: number };

// LocalhostLinkForwarding は、設定（InterfaceSettings.localhostLinkForwarding）の値である。省略は on。
export type LocalhostLinkForwarding = "on" | "ask" | "off";

// LinkOpening は、押したリンクの開き方である。forward は転送してから開き、ask は開き方を選ばせる。
export type LinkOpening = "direct" | "forward" | "ask";

// LinkOpenChoice は、押したリンクを実際に開く方法である。forwarded は転送してから開き、direct はそのまま開く。
export type LinkOpenChoice = "forwarded" | "direct";

// リンクのホストとして、別のマシンのループバックを指す名前。::1 は、転送の待ち受けと開くアドレスの組み合わせが
// 増えるわりに、開発サーバーが出すリンクにはほとんど出ないので扱わない。
const loopbackHostnames = new Set(["localhost", "127.0.0.1"]);

// ポートの書かれていない URL が使うポート。URL の解析は、既定のポートを空にする。
const schemePorts: Record<string, number> = { "http:": 80, "https:": 443 };

// ブラウザがこのページを開いているマシンのループバックの名前。[::1] は URL の hostname が角かっこ付きで返る。
const pageLoopbackHostnames = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function localhostLinkOf(target: string): LocalhostLink | null {
  let parsed: URL;
  try {
    parsed = new URL(target);
  } catch {
    return null;
  }
  const schemePort = schemePorts[parsed.protocol];
  if (schemePort === undefined || !loopbackHostnames.has(parsed.hostname)) return null;
  const port = parsed.port === "" ? schemePort : Number(parsed.port);
  return { destination: `${parsed.hostname}:${port}`, port };
}

export function localhostLinkForwardingOf(settings: InterfaceSettings): LocalhostLinkForwarding {
  return settings.localhostLinkForwarding ?? "on";
}

// linkOpeningFor は、セッションのターミナルで押した target の開き方を決める。転送するのは、別のマシンで動く
// セッション（SSH のセッションと、リモートセッションのローカルシェル）の localhost のリンクだけである。このマシンの
// ローカルシェルのリンクは、このマシンのポートを指すのでそのまま開く。ページを別のマシンから開いているときは、
// 転送の待ち受け（このマシンの 127.0.0.1）にブラウザが届かないので、転送しない。
export function linkOpeningFor({ target, sessionOnAnotherMachine, forwarding, pageHostname }: {
  target: string;
  sessionOnAnotherMachine: boolean;
  forwarding: LocalhostLinkForwarding;
  pageHostname: string;
}): LinkOpening {
  if (!sessionOnAnotherMachine || forwarding === "off" || !pageLoopbackHostnames.has(pageHostname)) return "direct";
  if (localhostLinkOf(target) === null) return "direct";
  return forwarding === "ask" ? "ask" : "forward";
}

// reusableForward は、link の転送先へ今も動いているローカル転送である。同じ転送先へ転送を重ねない。
export function reusableForward(forwards: readonly TerminalForward[], link: LocalhostLink): TerminalForward | undefined {
  return forwards.find((forward) => forward.kind === "local" && forward.problem === "" && forward.id !== "" && forward.to === link.destination);
}

// openedForward は、転送を始めた答え（セッションの一覧）のうち、始める前に無かった link の転送である。
export function openedForward({ listed, sessionId, link, before }: {
  listed: TerminalSessionList;
  sessionId: string;
  link: LocalhostLink;
  before: ReadonlySet<string>;
}): TerminalForward | undefined {
  const forwards = listed.sessions.find((session) => session.id === sessionId)?.forwards ?? [];
  return forwards.find((forward) => !before.has(forward.id) && forward.kind === "local" && forward.problem === "" && forward.to === link.destination);
}

// forwardedLinkURL は、target のホストとポートを、転送の待ち受け（listen。127.0.0.1:41234 の形）に替えた URL である。
// ホストは localhost にする。sshc の画面は 127.0.0.1 から配られ、cookie はポートを区別しないので、127.0.0.1 で
// 開くと、sshc の cookie を別のマシンのサーバーへ送ってしまう。Android のアプリも、127.0.0.1 の URL は
// 自分の画面の外へ渡さない。パス・クエリ・フラグメントはそのまま残す。
export function forwardedLinkURL(target: string, listen: string): string {
  const url = new URL(target);
  url.hostname = "localhost";
  url.port = listenPortOf(listen);
  return url.href;
}

function listenPortOf(listen: string): string {
  return listen.slice(listen.lastIndexOf(":") + 1);
}
