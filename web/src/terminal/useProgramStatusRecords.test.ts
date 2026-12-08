import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProgramStatusRecord } from "../api/terminalProgramStatuses";
import { sessionListPollIntervalMs } from "./sessions";
import { useProgramStatusRecords } from "./useProgramStatusRecords";

const readProgramStatusRecords = vi.hoisted(() => vi.fn<(asked: { runTarget: string | null; sessionId: string; signal?: AbortSignal }) => Promise<ProgramStatusRecord[] | null>>());
vi.mock("../api/terminalProgramStatuses", () => ({ readProgramStatusRecords }));

type Shown = { runTarget: string | null; sessionId: string } | null;

const explore: ProgramStatusRecord = { id: "main/explore", status: { state: "working", version: 2, changedAt: "2026-12-08T09:00:00Z" } };

async function settle(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe("useProgramStatusRecords", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    readProgramStatusRecords.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("カードを出しているあいだ、セッションの一覧と同じ間隔で読み直し、閉じたら読まない", async () => {
    readProgramStatusRecords.mockResolvedValue([explore]);
    const { result, rerender } = renderHook<readonly ProgramStatusRecord[], { shown: Shown }>(({ shown }) => useProgramStatusRecords(shown), {
      initialProps: { shown: { runTarget: "pelican", sessionId: "mirage" } },
    });
    await settle();
    expect(result.current).toEqual([explore]);
    expect(readProgramStatusRecords).toHaveBeenLastCalledWith(expect.objectContaining({ runTarget: "pelican", sessionId: "mirage" }));

    await settle(sessionListPollIntervalMs);
    expect(readProgramStatusRecords).toHaveBeenCalledTimes(2);

    rerender({ shown: null });
    expect(result.current).toEqual([]);
    await settle(sessionListPollIntervalMs * 2);
    expect(readProgramStatusRecords).toHaveBeenCalledTimes(2);
  });

  it("記録を読めない sshc エンジンからは、読み直さない", async () => {
    readProgramStatusRecords.mockResolvedValue(null);
    const { result } = renderHook(() => useProgramStatusRecords({ runTarget: "dunlin", sessionId: "r100" }));
    await settle();
    await settle(sessionListPollIntervalMs * 2);

    expect(result.current).toEqual([]);
    expect(readProgramStatusRecords).toHaveBeenCalledTimes(1);
  });

  it("別のセッションのカードに替わると、前のセッションの記録を出さない", async () => {
    readProgramStatusRecords.mockResolvedValueOnce([explore]).mockReturnValue(new Promise(() => {}));
    const { result, rerender } = renderHook(({ sessionId }) => useProgramStatusRecords({ runTarget: null, sessionId }), {
      initialProps: { sessionId: "mirage" },
    });
    await settle();
    expect(result.current).toEqual([explore]);

    rerender({ sessionId: "pelican" });
    expect(result.current).toEqual([]);
    // mirage を読み直す途中のものは終わらせる。
    expect(readProgramStatusRecords.mock.calls[1]?.[0].signal?.aborted).toBe(false);
    rerender({ sessionId: "mirage" });
    expect(readProgramStatusRecords.mock.calls[1]?.[0].signal?.aborted).toBe(true);
  });
});
