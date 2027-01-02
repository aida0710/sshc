import { failureCode } from "../api/client";
import type { CodeMessages } from "../i18n/codeText";
import type { Translate } from "../i18n/context";

// scanFailureMessages は、スキャンできなかった理由の code（sshc エンジンの internal/httpserver/knownhosts.go の
// knownHostsScanProblem）の文である。接続できなかった理由は、ターミナルの接続と同じ文で言う。名前解決の失敗と、
// 名前解決とネットワークのどちらで失敗したか分からないときは、ターミナルの文が設定の HostName を見るよう促し、欄に
// 打った名前には当てはまらないので分ける。
const scanFailureMessages: CodeMessages = {
  connect_refused: "terminal.connectRefused",
  connect_timed_out: "terminal.connectTimedOut",
  connect_host_not_found: "kh.scanHostNotFound",
  connect_no_network: "kh.scanNoNetwork",
  connect_host_unreachable: "terminal.connectHostUnreachable",
  connect_closed: "terminal.connectClosed",
  connect_closed_before_greeting: "terminal.connectClosedBeforeGreeting",
  unsafe_hostname: "kh.scanHostInvalid",
  unsafe_port: "conn.createPortInvalid",
};

// scanFailureReason は、スキャンできなかった理由の文を返す。分からなければ undefined を返す。
export function scanFailureReason(t: Translate, failure: unknown): string | undefined {
  const code = failureCode(failure);
  return Object.hasOwn(scanFailureMessages, code) ? t(scanFailureMessages[code]!) : undefined;
}
