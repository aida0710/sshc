import { forwardKindForKeyword, validForwardPort } from "./portForwarding";

// WrittenForward は、Host ブロックに書く転送1つである。
type WrittenForward = { keyword: string; values: readonly string[] };

// RepeatedForwardPort は、同じマシンの同じポートで待ち受ける転送の組である。
type RepeatedForwardPort<Forward> = {
  port: string;
  // onServer は、SSH接続先で待ち受けるか（リモート転送か）である。
  onServer: boolean;
  forwards: Forward[];
};

// repeatedForwardPorts は、待ち受けが重なる転送を、ポートごとにまとめて返す。sshc は待ち受けを 127.0.0.1 に限るので、
// 設定に書いたアドレスが違っても重なる。エンジンも同じ判定で保存を断る（internal/sshclient の SharesListener）。
export function repeatedForwardPorts<Forward extends WrittenForward>(forwards: readonly Forward[]): RepeatedForwardPort<Forward>[] {
  const listeners = new Map<string, RepeatedForwardPort<Forward>>();
  for (const forward of forwards) {
    const listener = listenerOf(forward);
    if (listener === null) continue;
    const key = `${listener.onServer ? "server" : "local"}:${listener.port}`;
    const sharing: RepeatedForwardPort<Forward> = listeners.get(key) ?? { ...listener, forwards: [] };
    sharing.forwards.push(forward);
    listeners.set(key, sharing);
  }
  return [...listeners.values()].filter((listener) => listener.forwards.length > 1);
}

// listenerOf は、転送が待ち受けるマシンとポートを返す。sshc が開けない書き方の転送なら null を返す。
function listenerOf({ keyword, values }: WrittenForward): { onServer: boolean; port: string } | null {
  const kind = forwardKindForKeyword(keyword);
  const [listen = "", ...destination] = values.join(" ").split(/\s+/u).filter((word) => word !== "");
  if (kind === undefined || destination.length !== (kind === "dynamic" ? 0 : 1)) return null;
  const port = /^(?:[^:]*:|\[[^\]]*\]:)?(\d+)$/u.exec(listen)?.[1] ?? "";
  return validForwardPort(port) ? { onServer: kind === "remote", port } : null;
}
