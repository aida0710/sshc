import type { ConversationToolCall } from "./conversationBlocks";

// stoppedResult は、ユーザーが止めたツールと、許可を断ったツールの結果の始まりである。Claude Code は、どちらも失敗と
// 同じ印（is_error）で記録し、同じ文を書く（2.1.358 で確認）。
const stoppedResult = "The user doesn't want to proceed with this tool use.";

// ToolCallOutcome は、ツールの呼び出しがどうなったかである。stopped は、ユーザーが止めたか、許可を断ったもので、
// ツールの失敗（failed）と分ける。
export type ToolCallOutcome = "running" | "finished" | "failed" | "stopped";

export function toolCallOutcome({ state, output }: ConversationToolCall): ToolCallOutcome {
  switch (state) {
    case "pending":
      return "running";
    case "finished":
      return "finished";
    case "errored":
      return output.startsWith(stoppedResult) ? "stopped" : "failed";
  }
}
