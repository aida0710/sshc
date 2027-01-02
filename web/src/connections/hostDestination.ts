import type { HostEntry } from "../api/config";
import { connectionAddress } from "./connectionAddress";

// 接続名に添えて出す、接続先がどこかの文を作る。Connections の一覧の行とコマンド検索の結果が、同じ接続先に同じ文を
// 出すために1か所に置く。

// hostDestination は、接続先のアドレスである。アドレスが分からない接続先では、書いてある設定ファイルを代わりにする。
export function hostDestination(host: HostEntry): string {
  const address = connectionAddress({ hostName: host.hostName ?? "", user: host.user ?? "", port: host.port ?? "" });
  return address === "" ? host.file.path ?? host.file.absolute : address;
}

// hostRowDestination は、接続先を並べる行に出す文である。sshc エンジンは接続名からアドレスを決めるので、同じ接続名の
// 接続先はどれも同じアドレスになる。duplicateAlias のときは、どのファイルの行かを添えて見分けられるようにする。
export function hostRowDestination(host: HostEntry, { duplicateAlias }: { duplicateAlias: boolean }): string {
  const destination = hostDestination(host);
  return duplicateAlias ? `${destination} · ${host.file.path ?? host.file.absolute}:${host.line}` : destination;
}
