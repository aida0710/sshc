import { readConversationId } from "../api/terminalConversationId";
import { useAimedSessionRead, type AimedSession } from "./useAimedSessionRead";

// useConversationId は、カードを出そうとしているセッションの Claude Code の会話の番号（Claude Code の言うセッション
// ID）を読む。/resume や /clear で会話が替わると番号も替わるので、カードを出しているあいだは読み直す（読む間合いは
// useAimedSessionRead）。shown が null のあいだと、sshc エンジンがまだ番号を見つけていないあいだは null を返す。
export function useConversationId(shown: AimedSession | null): string | null {
  const id = useAimedSessionRead(shown, readConversationId);
  return id === null || id === "" ? null : id;
}
