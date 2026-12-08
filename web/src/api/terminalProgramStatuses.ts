import { apiClient, failureCode } from "./client";
import { engineTerminalBase } from "./remoteEngines";
import type { components } from "./schema";
import { validateOpenAPISchema } from "./validators.generated";

// ProgramStatusRecord は、セッションが持つ OSC 7501 の記録1つと、それを見分ける id である。
export type ProgramStatusRecord = components["schemas"]["TerminalProgramStatusRecord"];
type ProgramStatusRecordList = components["schemas"]["TerminalProgramStatusRecordList"];

// 記録を読めないときのコード。セッションがもう無い、この操作より古い sshc エンジン（パスが無い）、リモートセッションに
// 届かない、のどれでも、カードは子の記録を出さないだけにする。
const recordsUnknownCodes = ["terminal_session_not_found", "not_found", "request_failed", "network_request_failed", "remote_engine_connect_failed", "remote_engine_not_running", "remote_engine_failed"];

// readProgramStatusRecords は、セッションの OSC 7501 の記録のすべてを返す。runTarget は、セッションを持つ sshc
// エンジン（null はクライアント）。読めなければ null。signal で、読むのをやめられる。
export async function readProgramStatusRecords({ runTarget, sessionId, signal }: {
  runTarget: string | null;
  sessionId: string;
  signal?: AbortSignal;
}): Promise<ProgramStatusRecord[] | null> {
  const base = runTarget === null ? "/api/v1/terminal" : engineTerminalBase(runTarget);
  try {
    const listed = validateOpenAPISchema<ProgramStatusRecordList>("TerminalProgramStatusRecordList", await apiClient.read(
      `${base}/sessions/${encodeURIComponent(sessionId)}/program-statuses`,
      { locallyHandledCodes: recordsUnknownCodes, ...(signal === undefined ? {} : { signal }) },
    ));
    return listed.records;
  } catch (error) {
    if (recordsUnknownCodes.includes(failureCode(error))) return null;
    throw error;
  }
}
