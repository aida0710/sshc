import { readProgramStatusRecords, type ProgramStatusRecord } from "../api/terminalProgramStatuses";
import { useAimedSessionRead, type AimedSession } from "./useAimedSessionRead";

const noRecords: readonly ProgramStatusRecord[] = [];

// useProgramStatusRecords は、カードを出そうとしているセッションの OSC 7501 の記録のすべてを読む。セッションの
// 一覧はいちばん急ぎの記録しか持たず、子の記録が変わっても一覧の記録は変わらないことがあるので、一覧とは別に
// 読み直す（読む間合いは useAimedSessionRead）。shown が null のあいだと、読めないあいだは空を返す。
export function useProgramStatusRecords(shown: AimedSession | null): readonly ProgramStatusRecord[] {
  return useAimedSessionRead(shown, readProgramStatusRecords) ?? noRecords;
}
