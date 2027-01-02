import type { TerminalSession } from "../api/terminalSessions";
import { activityRowKey, type RunTargetActivitySource } from "./sessionActivity";
import { terminalDisplayTitle, terminalSubtitle } from "./terminalPresentation";

// SessionNumbers は、名前と接続先が同じセッションを見分けるための番号（2、3、…）である。キーは activityRowKey。
// 番号を付けないセッションは入らない。
export type SessionNumbers = ReadonlyMap<string, number>;

// engineNamedTitleSources は、sshc エンジンが自動で決めた名前の由来である。ユーザーが付けた名前（user）には番号を付けない。
// プログラムやシェルが送った名前（terminal）にも付けない。ユーザーが printf などで付けた名前もこの由来で届き、応答からは
// 見分けられないためである。
const engineNamedTitleSources: ReadonlySet<string> = new Set(["program", "connection", "fallback"]);

// firstShownNumber は、番号を付ける最初のもの（2つ目）の番号である。1つ目は名前のまま出す。
const firstShownNumber = 2;

// sessionNumbers は、sshc エンジンごとに、名前と接続先が同じセッションを、シェルの開始が早い順に数える。一覧の順で
// 数えないのは、行を並べ替えても番号が変わらないようにするためである。
export function sessionNumbers(sources: readonly Pick<RunTargetActivitySource, "runTarget" | "sessions">[]): SessionNumbers {
  const numbers = new Map<string, number>();
  for (const { runTarget, sessions } of sources) {
    for (const alike of sessionsShownAlike(sessions)) {
      const [, ...numbered] = alike.sort(byShellStart);
      numbered.forEach((session, index) => numbers.set(activityRowKey({ runTarget, session }), firstShownNumber + index));
    }
  }
  return numbers;
}

// numberedTitle は、番号を付けた名前を1つの文にする。読み上げ、ブラウザのタブ、検索に使う。
export function numberedTitle(title: string, number: number | undefined): string {
  return number === undefined ? title : `${title} ${number}`;
}

// sessionsShownAlike は、sshc エンジンが名前を決めたセッションを、名前と接続先が同じものどうしでまとめる。
function sessionsShownAlike(sessions: readonly TerminalSession[]): TerminalSession[][] {
  const alike = new Map<string, TerminalSession[]>();
  for (const session of sessions) {
    if (!engineNamedTitleSources.has(session.presentation?.titleSource ?? "")) continue;
    const look = JSON.stringify([session.kind, terminalSubtitle(session), terminalDisplayTitle(session)]);
    alike.set(look, [...alike.get(look) ?? [], session]);
  }
  return [...alike.values()];
}

// 同じ時刻に始まったシェル（まとめて開いた接続など）は、一覧を読み直しても番号が入れ替わらないよう、id の順にする。
function byShellStart(a: TerminalSession, b: TerminalSession): number {
  return Date.parse(a.startedAt) - Date.parse(b.startedAt) || (a.id < b.id ? -1 : 1);
}
