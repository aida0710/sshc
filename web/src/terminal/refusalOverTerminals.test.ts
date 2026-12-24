import { describe, expect, it } from "vitest";
import { ApiError } from "../api/client";
import type { TerminalSession } from "../api/terminalSessions";
import type { SplitViewController } from "../splitView/useSplitView";
import { refusalOverTerminals } from "./refusalOverTerminals";

const shown: TerminalSession = {
  id: "s1", kind: "shell", workspaceId: "default", title: "r100", startedAt: "2026-12-23T00:00:00Z", state: "connected", problem: "", forwards: [],
};

function refusal(code: string, reason?: string): ApiError {
  return new ApiError(code, 502, { code, message: "request rejected", ...(reason === undefined ? {} : { reason }) });
}

// left は、一覧を最後に読めたときに出していたターミナルである。
function left(sessions: TerminalSession[]) {
  return { sessions, splitView: { state: { activeSessionId: sessions[0]?.id ?? null } } as SplitViewController };
}

function refused(remoteRefusal: ApiError | null, { openingRefused = false, listReceived = true, sessions = [shown], kept = left(sessions) } = {}) {
  return refusalOverTerminals({ remoteRefusal, openingRefused, listReceived, sessions }, { activeSessionId: sessions[0]?.id ?? null, kept });
}

describe("refusalOverTerminals", () => {
  it.for([
    ["remote_engine_unreachable", undefined],
    ["remote_engine_connect_failed", "connect_timed_out"],
    ["remote_engine_connect_failed", "connect_no_network"],
    ["remote_engine_connect_failed", "connection_failed"],
  ] as const)("接続が切れただけなら、出しているセッションの画面を残す（%s、%s）", ([code, reason]) => {
    const error = refusal(code, reason);
    expect(refused(error)).toEqual({ refusal: error, screenKept: true });
  });

  it.for([
    ["remote_engine_vault_locked", undefined],
    ["remote_engine_incompatible", undefined],
    ["remote_engine_not_running", undefined],
    ["remote_engine_connect_failed", "host_key_changed"],
    ["remote_engine_connect_failed", "authentication_rejected"],
  ] as const)("ユーザーが直すまで続く断りは、画面を隠す（%s、%s）", ([code, reason]) => {
    const error = refusal(code, reason);
    expect(refused(error)).toEqual({ refusal: error, screenKept: false });
  });

  it("出しているセッションが無ければ、画面を隠す", () => {
    const error = refusal("remote_engine_unreachable");
    expect(refused(error, { sessions: [] })).toEqual({ refusal: error, screenKept: false });
  });

  it("戻ってきた実行先に届かず、一覧をまだ受け取っていないときは、前に開いていたターミナルを残す", () => {
    const error = refusal("remote_engine_unreachable");
    expect(refused(error, { listReceived: false, sessions: [], kept: left([shown]) })).toEqual({ refusal: error, screenKept: true });
  });

  it("新しいセッションを開こうとして断られたら、画面を隠す", () => {
    const error = refusal("remote_engine_unreachable");
    expect(refused(error, { openingRefused: true })).toEqual({ refusal: error, screenKept: false });
  });

  it("断られていなければ、何も出さない", () => {
    expect(refused(null)).toBeNull();
  });
});
