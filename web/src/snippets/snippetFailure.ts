import { failureCode } from "../api/client";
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
  snippet_steps_startup_only: "snippets.stepsStartupOnly",
};

export function describeSnippetFailure(t: Translate, error: unknown): string {
  const code = failureCode(error);
  const refusal = code === "invalid_snippet" ? describeSnippetRefusal(t, error) : "";
  return refusal || codeText(t, code, { messages: snippetFailureMessages, fallback: "snippets.failed" });
}
