import { ApiError } from "../api/client";
import type { Translate } from "../i18n/context";
import { codeText, type CodeMessages } from "../i18n/codeText";

// 転送を開けなかった理由の語（internal/terminal の ForwardProblem*）の言い方。
// Go のエラーの文は engine がターミナルか API の detail に残す。
const forwardProblems: CodeMessages = {
  address_in_use: "terminal.forwardProblem.addressInUse",
  permission_denied: "terminal.forwardProblem.permissionDenied",
  agent_unreachable: "terminal.forwardProblem.agentUnreachable",
  failed: "terminal.forwardProblem.failed",
  remote_denied: "terminal.forwardProblem.remoteDenied",
  remote_timeout: "terminal.forwardProblem.remoteTimeout",
  remote_prohibited: "terminal.forwardProblem.remoteProhibited",
  destination_refused: "terminal.forwardProblem.destinationRefused",
};

export function describeForwardProblem(t: Translate, problem: string): string {
  return codeText(t, problem, { messages: forwardProblems, fallback: "terminal.forwardProblem.failed" });
}

// forwardProblemIsSpecific は、理由の語だけで何が起きたかを言えるかを返す。言えない
// ときは、engine の detail を補足として出す。
function forwardProblemIsSpecific(problem: string): boolean {
  return problem !== "failed" && Object.hasOwn(forwardProblems, problem);
}

// specificForwardProblem は、待ち受けを開けなかった操作の失敗から、何が起きたかを言える理由の語を取り出す。無ければ空。
export function specificForwardProblem(caught: unknown): string {
  if (!(caught instanceof ApiError) || caught.code !== "terminal_forward_bind_failed") return "";
  const reason = caught.problem?.reason ?? "";
  return forwardProblemIsSpecific(reason) ? reason : "";
}

// describeForwardFailure は、転送を始める・止める操作が断られた理由の言い方である。
export function describeForwardFailure(t: Translate, caught: unknown): string {
  if (caught instanceof ApiError) {
    if (caught.code === "terminal_forward_bind_failed") {
      const reason = specificForwardProblem(caught);
      if (reason !== "") return describeForwardProblem(t, reason);
      if (caught.problem?.detail) return t("terminal.forwardStartFailed", { detail: caught.problem.detail });
    }
    // 開く前に確かめた転送先へ、接続先からつなげなかった（checkDestination）。
    if (caught.code === "terminal_forward_unreachable") return describeForwardProblem(t, caught.problem?.reason ?? "");
    if (caught.code === "terminal_forward_unavailable") return t("terminal.forwardUnavailable");
    if (caught.code === "invalid_terminal_forward" || caught.code === "invalid_request") return t("terminal.forwardInvalid");
  }
  return t("terminal.forwardFailed");
}
