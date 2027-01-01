import type { MessageKey } from "../i18n/messages";
import { readPort, splitHostAndPort } from "../rules/hostAndPort";
import { isValidHostName } from "../rules/rules";

// 既定のポートの鍵を、known_hosts はホスト名だけで書く。
const defaultPort = 22;

export type HostAndPort = { host: string; port: number };

type ScanDestinationProblem = "empty" | "host" | "port";

// scanDestinationMessages は、打ったものをスキャンできない理由を、欄の下に出す文の key である。
export const scanDestinationMessages: Record<ScanDestinationProblem, MessageKey> = {
  empty: "kh.scanHostMissing",
  host: "kh.scanHostInvalid",
  port: "conn.createPortInvalid",
};

// readScanDestination は、打った host[:port] を読む。スキャンできなければ、その理由を返す。
export function readScanDestination(typed: string): HostAndPort | ScanDestinationProblem {
  const text = typed.trim();
  if (text === "") return "empty";
  const split = splitHostAndPort(text);
  if (split === null || !isValidHostName(split.host)) return "host";
  if (split.port === undefined) return { host: split.host, port: defaultPort };
  const port = readPort(split.port);
  return port === null ? "port" : { host: split.host, port };
}

// knownHostsField は、known_hosts がそのホストを書く形にする（sshc エンジンの knownhosts.HostField と同じ）。スキャンした
// 鍵を、追加したあとの一覧と同じ名前で見せるためである。
export function knownHostsField({ host, port }: HostAndPort): string {
  return port === defaultPort ? host : `[${host}]:${port}`;
}
