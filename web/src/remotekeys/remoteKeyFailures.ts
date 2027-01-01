import { ApiError, failureCode } from "../api/client";
import { codeText, type CodeMessages } from "../i18n/codeText";
import type { Translate } from "../i18n/context";

// planFailureMessages は、登録内容を確認できなかった理由のうち、ユーザーが直せるものの文である。
const planFailureMessages: CodeMessages = {
  config_not_confirmable: "rk.configNotConfirmable",
  invalid_public_key: "rk.invalidPublicKey",
};

// connectionFailureMessages は、接続できなかった理由の code（sshcエンジンの internal/httpserver/sshconnect.go の
// connectProblem と knownConnectFailure、remotekey.go の remoteKeyProblem）の文である。ターミナルの接続と同じ文で言う。
// 自動再接続やターミナルの表示に触れる文はこの画面に当てはまらないので、rk. の文に分ける。
const connectionFailureMessages: CodeMessages = {
  alias_unresolvable: "terminal.unresolvable",
  jump_depth_exceeded: "terminal.jumpDepthExceeded",
  route_misconfigured: "terminal.routeMisconfigured",
  vpn_route_refused: "rk.vpnRouteRefused",
  vpn_route_disconnected: "terminal.vpnRouteDisconnected",
  host_key_unknown: "rk.hostKeyUnknown",
  host_key_changed: "rk.hostKeyChanged",
  host_key_revoked: "terminal.hostKeyRevoked",
  known_hosts_symlink: "terminal.knownHostsSymlink",
  known_hosts_outside_workspace: "terminal.knownHostsOutsideWorkspace",
  identity_unavailable: "terminal.identityUnavailable",
  key_passphrase_required: "terminal.keyPassphraseRequired",
  authentication_unavailable: "terminal.authenticationUnavailable",
  authentication_rejected: "rk.authenticationRejected",
  prompt_unavailable: "rk.promptUnavailable",
  proxy_authentication_required: "rk.proxyAuthenticationRequired",
  connect_refused: "terminal.connectRefused",
  connect_timed_out: "terminal.connectTimedOut",
  connect_host_not_found: "terminal.connectHostNotFound",
  connect_no_network: "terminal.connectNoNetwork",
  connect_host_unreachable: "terminal.connectHostUnreachable",
  connect_closed: "terminal.connectClosed",
  connect_closed_before_greeting: "terminal.connectClosedBeforeGreeting",
  connect_forwarding_prohibited: "terminal.connectForwardingProhibited",
};

// registrationIncomplete は、接続先で登録のコマンドを始めたが、最後まで実行できたことを確かめられなかった code である。
const registrationIncomplete = "registration_incomplete";

// planFailure は、登録内容を確認できなかった理由の文である。
export function planFailure(t: Translate, failure: unknown): string {
  return codeText(t, failureCode(failure), { messages: planFailureMessages, fallback: "rk.planFailed" });
}

// registrationFailure は、鍵を登録できなかった理由の文である。
export function registrationFailure(t: Translate, failure: unknown): string {
  const code = failureCode(failure);
  if (code === registrationIncomplete) {
    const message = t("rk.registrationIncomplete");
    const output = failure instanceof ApiError ? (failure.problem?.detail ?? "").trim() : "";
    return output === "" ? message : t("rk.withRemoteOutput", { message, output });
  }
  const reason = Object.hasOwn(connectionFailureMessages, code) ? connectionFailureMessages[code] : undefined;
  return reason === undefined ? t("rk.registerFailed") : t("rk.notRegisteredBecause", { reason: t(reason) });
}

// needsManualSteps は、sshc からは登録できず、手動の手順を見せる失敗かを返す。
export function needsManualSteps(failure: unknown): boolean {
  return ["unsupported_remote", registrationIncomplete].includes(failureCode(failure));
}
