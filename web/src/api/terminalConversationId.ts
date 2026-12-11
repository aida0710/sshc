import { apiClient, failureCode } from "./client";
import { engineTerminalBase } from "./remoteEngines";
import type { components } from "./schema";
import { validateOpenAPISchema } from "./validators.generated";

type ConversationId = components["schemas"]["TerminalConversationID"];

// sshc エンジンが番号をまだ見つけていないときのコード。Claude Code が走り出してすぐか、/resume や /clear で会話が
// 替わったすぐあとである。少しあとに読み直せば分かる。
const notFoundYetCode = "terminal_conversation_unavailable";

// 番号を読めないときのコード。セッションがもう無い、この操作より古い sshc エンジン（パスが無い）、リモートセッションに
// 届かない、のどれでも、カードはコピーのボタンを出さないだけにする。
const unreadableCodes = ["terminal_session_not_found", "not_found", "request_failed", "network_request_failed", "remote_engine_connect_failed", "remote_engine_not_running", "remote_engine_failed"];

// readConversationId は、セッションの前面の Claude Code の会話の番号（Claude Code の言うセッション ID）を返す。
// runTarget は、セッションを持つ sshc エンジン（null はクライアント）。エンジンがまだ見つけていなければ ""、
// 読めなければ null。signal で、読むのをやめられる。
export async function readConversationId({ runTarget, sessionId, signal }: {
  runTarget: string | null;
  sessionId: string;
  signal?: AbortSignal;
}): Promise<string | null> {
  const base = runTarget === null ? "/api/v1/terminal" : engineTerminalBase(runTarget);
  try {
    const answered = validateOpenAPISchema<ConversationId>("TerminalConversationID", await apiClient.read(
      `${base}/sessions/${encodeURIComponent(sessionId)}/conversation/id`,
      { locallyHandledCodes: [notFoundYetCode, ...unreadableCodes], ...(signal === undefined ? {} : { signal }) },
    ));
    return answered.id;
  } catch (error) {
    const code = failureCode(error);
    if (code === notFoundYetCode) return "";
    if (unreadableCodes.includes(code)) return null;
    throw error;
  }
}
