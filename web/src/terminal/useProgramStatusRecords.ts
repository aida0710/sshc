import { useEffect, useState } from "react";
import { readProgramStatusRecords, type ProgramStatusRecord } from "../api/terminalProgramStatuses";
import { sessionListPollIntervalMs } from "./sessions";

const noRecords: readonly ProgramStatusRecord[] = [];

// useProgramStatusRecords は、カードを出しているセッションの OSC 7501 の記録のすべてを、出しているあいだだけ読む。
// セッションの一覧はいちばん急ぎの記録しか持たず、子の記録が変わっても一覧の記録は変わらないことがあるので、
// 一覧と同じ間隔で読み直す。読めない sshc エンジン（この操作より古いもの）からは一度で読むのをやめる。
// shown が null のあいだは読まない。
export function useProgramStatusRecords(shown: { runTarget: string | null; sessionId: string } | null): readonly ProgramStatusRecord[] {
  const runTarget = shown?.runTarget ?? null;
  const sessionId = shown?.sessionId ?? null;
  const key = sessionId === null ? null : `${runTarget ?? ""}\n${sessionId}`;
  const [read, setRead] = useState<{ key: string; records: readonly ProgramStatusRecord[] } | null>(null);

  useEffect(() => {
    if (key === null || sessionId === null) return;
    let current = true;
    let timer: number | undefined;
    const readAgain = async () => {
      const records = await readProgramStatusRecords(runTarget, sessionId).catch(() => null);
      if (!current) return;
      setRead({ key, records: records ?? noRecords });
      if (records !== null) timer = window.setTimeout(() => void readAgain(), sessionListPollIntervalMs);
    };
    void readAgain();
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [key, runTarget, sessionId]);

  return read !== null && read.key === key ? read.records : noRecords;
}
