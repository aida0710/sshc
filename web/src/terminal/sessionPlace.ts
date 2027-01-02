import { runTargetName } from "../api/runTargetNames";
import type { Translate } from "../i18n/context";
import type { ActivitySession } from "./sessionActivity";
import { terminalDisplayTitle, terminalSubtitle } from "./terminalPresentation";

// セッションがどこにあるかの文を「接続先 · ワークスペース · リモートセッション」の順で組み立てる。状態ごとの並びの行の
// 2行目と、その行に載せたときのカードが、同じ順で同じ語を出すために1か所に置く。接続先を先に置くのは、幅が足りない
// ときに後ろから切れて、接続先が残るようにするためである。

// sessionPlace は、カードに出す全部の文である。
export function sessionPlace(t: Translate, entry: ActivitySession): string {
  return joinDistinct([terminalSubtitle(entry.session, t, entry.runTarget), entry.workspaceName, connectionNameOf(entry)]);
}

// sessionRowPlace は、行の2行目に出す文である。すぐ上の名前が接続先と同じ行では、同じ語が2行続かないよう接続先を省く。
// showRunTarget は、セッションのある sshc エンジンが2つ以上あるか。1つだけなら見分けは要らないので、リモートセッションの
// 接続名を添えない。
export function sessionRowPlace({ t, entry, showRunTarget }: { t: Translate; entry: ActivitySession; showRunTarget: boolean }): string {
  const destination = terminalSubtitle(entry.session, t, entry.runTarget);
  const shownDestination = destination === terminalDisplayTitle(entry.session) ? null : destination;
  // ローカルシェルの接続先は、リモートセッションの接続名そのものなので、接続先を省いた行でも添え直さない。
  const connectionName = connectionNameOf(entry);
  const shownRunTarget = showRunTarget && connectionName !== destination ? connectionName : null;
  return joinDistinct([shownDestination, entry.workspaceName, shownRunTarget]);
}

// connectionNameOf は、セッションが動いているリモートセッションの接続名である。このマシンなら null。
function connectionNameOf({ runTarget }: ActivitySession): string | null {
  return runTarget === null ? null : runTargetName(runTarget);
}

// joinDistinct は、同じ名前を2度書かずに並べる。
function joinDistinct(names: readonly (string | null)[]): string {
  return [...new Set(names.filter((name) => name !== null))].join(" · ");
}
