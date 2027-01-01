import { ApiError, failureCode } from "../api/client";
import type { Translate } from "../i18n/context";
import { codeText, type CodeMessages } from "../i18n/codeText";
import { describeSnippetRefusal } from "./snippetRefusal";

// エンジンが snippet の API で返す失敗 code（internal/httpserver/snippets.go の
// snippetProblem）を、画面に出す文へ変える。
const snippetFailureMessages: CodeMessages = {
  snippet_not_found: "snippets.notFound",
  snippet_preview_changed: "snippets.previewChanged",
  action_token_invalid: "snippets.previewChanged",
  action_token_expired: "terminal.command.reviewExpired",
  snippet_jobs_full: "snippets.jobsFull",
  snippet_job_finished: "snippets.jobFinished",
  snippet_limit: "snippets.limitReached",
  startup_snippet_limit: "snippets.startupLimitReached",
  invalid_snippet: "snippets.invalid",
  file_too_large: "refusal.file_too_large",
  snippet_steps_startup_only: "snippets.stepsStartupOnly",
};

// 接続先の設定を解決できない失敗の文である。エンジンは、どの接続先かを detail で返す（unresolvedTargetRefusal）。
const unresolvedTargetMessages: CodeMessages = {
  alias_unresolvable: "snippets.targetUnresolvable",
  jump_depth_exceeded: "snippets.targetJumpDepthExceeded",
};

export function describeSnippetFailure(t: Translate, error: unknown): string {
  const code = failureCode(error);
  const unresolved = Object.hasOwn(unresolvedTargetMessages, code) ? unresolvedTargetMessages[code] : undefined;
  if (unresolved !== undefined) return t(unresolved, { alias: (error instanceof ApiError && error.problem?.detail) || "" });
  const refusal = code === "invalid_snippet" ? describeSnippetRefusal(t, error) : "";
  return refusal || codeText(t, code, { messages: snippetFailureMessages, fallback: "snippets.failed" });
}
