import { useEffect, useState } from "react";
import { readProgramStatusRecords, type ProgramStatusRecord } from "../api/terminalProgramStatuses";
import { sessionListPollIntervalMs } from "./sessions";

const noRecords: readonly ProgramStatusRecord[] = [];

// useProgramStatusRecords は、カードを出そうとしている（待っているか、出している）セッションの OSC 7501 の記録の
// すべてを読む。待っているあいだから読むのは、カードが出たときに子の記録をそろえておくためである。セッションの
// 一覧はいちばん急ぎの記録しか持たず、子の記録が変わっても一覧の記録は変わらないことがあるので、出しているあいだは
// 一覧と同じ間隔で読み直す。読めない sshc エンジン（この操作より古いもの）からは一度で読むのをやめる。
// 別の行へ移ったときと閉じたときは、答えを待っている読み取りを終わらせる。shown が null のあいだは読まない。
export function useProgramStatusRecords(shown: { runTarget: string | null; sessionId: string } | null): readonly ProgramStatusRecord[] {
  const runTarget = shown?.runTarget ?? null;
  const sessionId = shown?.sessionId ?? null;
  const key = sessionId === null ? null : `${runTarget ?? ""}\n${sessionId}`;
  const [read, setRead] = useState<{ key: string; records: readonly ProgramStatusRecord[] } | null>(null);

  useEffect(() => {
    if (key === null || sessionId === null) return;
    const reads = new AbortController();
    let timer: number | undefined;
    const readAgain = async () => {
      const records = await readProgramStatusRecords({ runTarget, sessionId, signal: reads.signal }).catch(() => null);
      if (reads.signal.aborted) return;
      setRead({ key, records: records ?? noRecords });
      if (records !== null) timer = window.setTimeout(() => void readAgain(), sessionListPollIntervalMs);
    };
    void readAgain();
    return () => {
      reads.abort();
      window.clearTimeout(timer);
    };
  }, [key, runTarget, sessionId]);

  return read !== null && read.key === key ? read.records : noRecords;
}
