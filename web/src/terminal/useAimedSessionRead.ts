import { useEffect, useState } from "react";
import { sessionListPollIntervalMs } from "./sessions";

// AimedSession は、カードを出そうとしている（待っているか、出している）セッションである。runTarget は、セッションを
// 持つ sshc エンジン（null はクライアント）。
export type AimedSession = { runTarget: string | null; sessionId: string };

// AimedSessionRead は、セッションについて sshc エンジンから何かを読む。読めなければ null を返す。
export type AimedSessionRead<Value> = (request: AimedSession & { signal: AbortSignal }) => Promise<Value | null>;

// useAimedSessionRead は、カードを出そうとしているセッションについて、セッションの一覧に無いものを read で読む。
// 待っているあいだから読むのは、カードが出たときに中身をそろえておくためである。読んだものは一覧が変わらなくても
// 変わることがあるので、出しているあいだは一覧と同じ間隔で読み直す。read が null を返した sshc エンジン（この操作
// より古いもの）からは、一度で読むのをやめる。別の行へ移ったときと閉じたときは、答えを待っている読み取りを
// 終わらせる。aimed が null のあいだは読まず、読めていないあいだは null を返す。read は、描くたびに変わらない
// 関数を渡す。
export function useAimedSessionRead<Value>(aimed: AimedSession | null, read: AimedSessionRead<Value>): Value | null {
  const runTarget = aimed?.runTarget ?? null;
  const sessionId = aimed?.sessionId ?? null;
  const key = sessionId === null ? null : `${runTarget ?? ""}\n${sessionId}`;
  const [answered, setAnswered] = useState<{ key: string; value: Value | null } | null>(null);

  useEffect(() => {
    if (key === null || sessionId === null) return;
    const reads = new AbortController();
    let timer: number | undefined;
    const readAgain = async () => {
      const value = await read({ runTarget, sessionId, signal: reads.signal }).catch(() => null);
      if (reads.signal.aborted) return;
      setAnswered({ key, value });
      if (value !== null) timer = window.setTimeout(() => void readAgain(), sessionListPollIntervalMs);
    };
    void readAgain();
    return () => {
      reads.abort();
      window.clearTimeout(timer);
    };
  }, [key, read, runTarget, sessionId]);

  return answered !== null && answered.key === key ? answered.value : null;
}
